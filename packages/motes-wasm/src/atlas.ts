import { engine } from "./engine.ts";
import type { EngineAtlasAccessHandle, EngineAtlasHandle } from "./engine.ts";
import { assertCellId } from "./functions.ts";
import { toEngineJson } from "./json.ts";
import type { Cell } from "./space.ts";
import {
  Binding,
  buildEngineSpec,
  packSignalArgs,
  unpackPen,
  unpackSignals,
  unpackStrokes,
} from "./world.ts";
import type { Pen, Signal, SpawnInit, Stroke, WorldSpec } from "./world.ts";

const WATERMARK_STRIDE = 3;

/** Coordinates a cell write target `(tier, kind, slot, field)` inside an {@link Atlas} or {@link AtlasAccess}. */
export interface TierFieldRef {
  readonly tier: number;
  readonly kind: string;
  readonly slot: Cell;
  readonly field: string;
}

/** Conserved ledger binding reconciling totals across adjacent atlas tiers. */
export interface LedgerBinding {
  readonly parentKind: string;
  readonly parentField: string;
  readonly childKind: string;
  readonly childField: string;
  readonly quantum: number;
}

/** Recorded watermark entry `(scope, cell, tick)` inside a hierarchical {@link Atlas}. */
export interface WatermarkEntry {
  readonly scope: number;
  readonly cell: Cell;
  readonly tick: number;
}

/** Scoped access handle passed into `syncDown` and `syncUp` tier coupling callbacks. */
export interface AtlasAccess {
  readonly tick: number;
  readonly tierCount: number;
  read: (tier: number, kind: string, slot: Cell, field: string) => number;
  write: (target: Readonly<TierFieldRef>, value: number) => void;
  wakeCell: (tier: number, cell: Cell) => void;
  emit: (tier: number, signal: Readonly<Signal>) => void;
  total: (tier: number, kind: string, field: string) => number;
  materialisedTotal: (tier: number, kind: string, field: string) => number;
  getWatermark: (scope: number, cell: Cell) => number | undefined;
  setWatermark: (scope: number, cell: Cell, tick: number) => void;
}

/** Coupling specification connecting a parent tier and a child tier in an {@link AtlasSpec}. */
export interface TierCouplingSpec {
  readonly name: string;
  readonly parentTier: number;
  readonly childTier: number;
  readonly periodRatio: number;
  readonly ledgers?: readonly LedgerBinding[];
  readonly syncDown?: (access: Readonly<AtlasAccess>, tick: number) => void;
  readonly syncUp?: (access: Readonly<AtlasAccess>, tick: number) => void;
}

/** Specification of a deterministic multi-tier hierarchical simulation atlas. */
export interface AtlasSpec {
  readonly tiers: readonly WorldSpec[];
  readonly couplings: readonly TierCouplingSpec[];
}

/** A running multi-tier simulation atlas. */
export interface Atlas extends Disposable {
  readonly tick: number;
  readonly tierCount: number;
  step: () => void;
  run: (ticks: number) => void;
  tierTick: (tier: number) => number;
  tierRead: (tier: number, kind: string, slot: Cell, field: string) => number;
  tierWrite: (target: Readonly<TierFieldRef>, value: number) => void;
  tierTotal: (tier: number, kind: string, field: string) => number;
  tierCountOf: (tier: number, kind: string) => number;
  tierMaterialisedChunkCount: (tier: number, kind: string) => number;
  tierWakeCell: (tier: number, cell: Cell) => void;
  tierAddFocus: (tier: number, id: number, center: Cell, radius: number) => void;
  /**
   * Creates a free mote of a kind in a tier outside any system.
   * @param tier - The tier.
   * @param kind - A free kind of the tier.
   * @param init - Its position and any field values that differ from the initial ones.
   * @returns The new mote's id.
   */
  tierSpawn: (tier: number, kind: string, init: Readonly<SpawnInit>) => number;
  /** The cells woken for the next tick in a tier, in ascending order. */
  tierWokenCells: (tier: number) => readonly Cell[];
  /** The signals pending in a tier, in delivery order. */
  tierPendingSignals: (tier: number) => readonly Signal[];
  /** The slots of the living motes of a kind in a tier, in ascending order: every cell for a patch kind. */
  tierSlots: (tier: number, kind: string) => readonly Cell[];
  /** The position of a mote of a kind in a tier: the centre of its cell for a patch. */
  tierPositionOf: (tier: number, kind: string, slot: Cell) => readonly number[];
  /** The slots of the living motes of a free kind in a cell of a tier, in slot order. */
  tierOccupants: (tier: number, kind: string, cell: Cell) => readonly Cell[];
  /** The slots of the living motes of a free kind of a tier within a radius of a point of its continuous space, boundary included, in slot order. */
  tierWithinRadius: (
    tier: number,
    kind: string,
    centre: readonly number[],
    radius: number,
  ) => readonly Cell[];
  /** The pen of a living mote of a kind in a tier. */
  tierPen: (tier: number, kind: string, slot: Cell) => Pen;
  /** Lowers the pen of a mote of a kind in a tier, so its moves draw strokes. */
  tierPenDown: (tier: number, kind: string, slot: Cell) => void;
  /** Raises the pen of a mote of a kind in a tier, so its moves draw nothing. */
  tierPenUp: (tier: number, kind: string, slot: Cell) => void;
  /** Sets the colour of the pen of a mote of a kind in a tier, a whole number from 0 below 2^32. */
  tierSetPenColour: (tier: number, kind: string, slot: Cell, colour: number) => void;
  /** Sets the width of the pen of a mote of a kind in a tier, finite and positive. */
  tierSetPenWidth: (tier: number, kind: string, slot: Cell, width: number) => void;
  /** Removes every stroke a mote of a kind in a tier has drawn. */
  tierClearDrawing: (tier: number, kind: string, slot: Cell) => void;
  /** The drawing of a tier: every stroke drawn and not cleared, in the order drawn. */
  tierStrokes: (tier: number) => readonly Stroke[];
  watermarks: () => readonly WatermarkEntry[];
  serialise: () => Uint8Array;
  load: (bytes: Uint8Array) => void;
}

function wrapAccess(handle: Readonly<EngineAtlasAccessHandle>): AtlasAccess {
  return {
    emit: (tier, signal) => {
      const packed = packSignalArgs(signal);
      handle.emit(tier, packed.header, packed.meta, packed.payload);
    },
    getWatermark: (scope, cell) => handle.getWatermark(scope, assertCellId(cell, "cell")),
    materialisedTotal: (tier, kind, field) => handle.materialisedTotal(tier, kind, field),
    read: (tier, kind, slot, field) => handle.read(tier, kind, assertCellId(slot, "slot"), field),
    setWatermark: (scope, cell, tick) => {
      handle.setWatermark(scope, assertCellId(cell, "cell"), assertCellId(tick, "tick"));
    },
    get tick(): number {
      return handle.tick;
    },
    get tierCount(): number {
      return handle.tierCount;
    },
    total: (tier, kind, field) => handle.total(tier, kind, field),
    wakeCell: (tier, cell) => {
      handle.wakeCell(tier, assertCellId(cell, "cell"));
    },
    write: (target, value) => {
      handle.write(
        Float64Array.of(target.tier, assertCellId(target.slot, "slot")),
        target.kind,
        target.field,
        value,
      );
    },
  };
}

function unpackWatermarks(packed: Readonly<Float64Array>): WatermarkEntry[] {
  const entries: WatermarkEntry[] = [];
  for (let i = 0; i < packed.length; i += WATERMARK_STRIDE) {
    const scope = packed[i];
    const cell = packed[i + 1];
    const tick = packed[i + 2];
    if (scope === undefined || cell === undefined || tick === undefined) {
      throw new RangeError("truncated watermark record returned from engine");
    }
    entries.push({ cell, scope, tick });
  }

  return entries;
}

/**
 * Wraps the engine's atlas.
 * @param handle - The engine's atlas.
 * @param dimensions - The coordinates of a point of each tier's space, by tier.
 * @returns The atlas.
 */
function wrapAtlas(handle: Readonly<EngineAtlasHandle>, dimensions: readonly number[]): Atlas {
  const dimensionsOf = (tier: number): number => {
    const found = dimensions[tier];
    if (found === undefined) {
      throw new RangeError(`the atlas has no tier ${String(tier)}`);
    }

    return found;
  };

  return {
    load: (bytes) => {
      handle.load(bytes);
    },
    run: (ticks) => {
      handle.run(assertCellId(ticks, "ticks"));
    },
    serialise: () => handle.serialise(),
    step: () => {
      handle.step();
    },
    [Symbol.dispose]: () => {
      handle.free();
    },
    get tick(): number {
      return handle.tick;
    },
    tierAddFocus: (tier, id, center, radius) => {
      handle.tierAddFocus(tier, id, assertCellId(center, "center"), radius);
    },
    tierSpawn: (tier, kind, init) =>
      handle.tierSpawn(
        tier,
        kind,
        Float64Array.from(init.position),
        toEngineJson(init.fields ?? {}),
      ),
    tierWokenCells: (tier) => [...handle.tierWokenCells(tier)],
    tierPendingSignals: (tier) => unpackSignals(handle.tierPendingSignals(tier)),
    tierOccupants: (tier, kind, cell) => [
      ...handle.tierOccupants(tier, kind, assertCellId(cell, "cell")),
    ],
    tierWithinRadius: (tier, kind, centre, radius) => [
      ...handle.tierWithinRadius(tier, kind, Float64Array.from(centre), radius),
    ],
    tierClearDrawing: (tier, kind, slot) => {
      handle.tierClearDrawing(tier, kind, assertCellId(slot, "slot"));
    },
    tierPen: (tier, kind, slot) =>
      unpackPen(handle.tierPen(tier, kind, assertCellId(slot, "slot"))),
    tierPenDown: (tier, kind, slot) => {
      handle.tierPenDown(tier, kind, assertCellId(slot, "slot"));
    },
    tierPenUp: (tier, kind, slot) => {
      handle.tierPenUp(tier, kind, assertCellId(slot, "slot"));
    },
    tierSetPenColour: (tier, kind, slot, colour) => {
      handle.tierSetPenColour(tier, kind, assertCellId(slot, "slot"), colour);
    },
    tierSetPenWidth: (tier, kind, slot, width) => {
      handle.tierSetPenWidth(tier, kind, assertCellId(slot, "slot"), width);
    },
    tierStrokes: (tier) => unpackStrokes(handle.tierStrokes(tier), dimensionsOf(tier)),
    tierPositionOf: (tier, kind, slot) => [
      ...handle.tierPositionOf(tier, kind, assertCellId(slot, "slot")),
    ],
    tierSlots: (tier, kind) => [...handle.tierSlots(tier, kind)],
    get tierCount(): number {
      return handle.tierCount;
    },
    tierCountOf: (tier, kind) => handle.tierCountOf(tier, kind),
    tierMaterialisedChunkCount: (tier, kind) => handle.tierMaterialisedChunkCount(tier, kind),
    tierRead: (tier, kind, slot, field) =>
      handle.tierRead(tier, kind, assertCellId(slot, "slot"), field),
    tierTick: (tier) => handle.tierTick(tier),
    tierTotal: (tier, kind, field) => handle.tierTotal(tier, kind, field),
    tierWakeCell: (tier, cell) => {
      handle.tierWakeCell(tier, assertCellId(cell, "cell"));
    },
    tierWrite: (target, value) => {
      handle.tierWrite(
        Float64Array.of(target.tier, assertCellId(target.slot, "slot")),
        target.kind,
        target.field,
        value,
      );
    },
    watermarks: () => unpackWatermarks(handle.watermarks()),
  };
}

function buildAtlas(spec: Readonly<AtlasSpec>, snapshot: Uint8Array | undefined): Atlas {
  const engineAtlasSpec = new (engine().EngineAtlasSpec)();
  const bindings: Binding[] = [];
  try {
    for (const tierSpec of spec.tiers) {
      const binding = new Binding();
      bindings.push(binding);
      const builtTier = buildEngineSpec(tierSpec, binding);
      try {
        engineAtlasSpec.addTier(builtTier);
      } finally {
        builtTier.free();
      }
    }

    for (const coupling of spec.couplings) {
      const down = coupling.syncDown;
      const up = coupling.syncUp;
      const couplingIndex = engineAtlasSpec.addCoupling(
        coupling.name,
        Float64Array.of(
          coupling.parentTier,
          coupling.childTier,
          assertCellId(coupling.periodRatio, "periodRatio"),
        ),
        down === undefined
          ? null
          : (rawAccess, tick): void => {
              down(wrapAccess(rawAccess), tick);
            },
        up === undefined
          ? null
          : (rawAccess, tick): void => {
              up(wrapAccess(rawAccess), tick);
            },
      );
      for (const ledger of coupling.ledgers ?? []) {
        engineAtlasSpec.addLedger(
          couplingIndex,
          toEngineJson({
            childField: ledger.childField,
            childKind: ledger.childKind,
            parentField: ledger.parentField,
            parentKind: ledger.parentKind,
          }),
          ledger.quantum,
        );
      }
    }

    const handle =
      snapshot === undefined
        ? engine().EngineAtlas.create(engineAtlasSpec)
        : engine().EngineAtlas.restore(engineAtlasSpec, snapshot);

    for (const [tier, binding] of bindings.entries()) {
      binding.bind(handle.tierPass(tier));
    }

    return wrapAtlas(
      handle,
      spec.tiers.map((tier) => tier.space.dimensions),
    );
  } finally {
    engineAtlasSpec.free();
  }
}

/** Creates a hierarchical multi-tier {@link Atlas} at tick `0`. */
export function createAtlas(spec: Readonly<AtlasSpec>): Atlas {
  return buildAtlas(spec, undefined);
}

/** Restores a hierarchical multi-tier {@link Atlas} from snapshot bytes. */
export function restoreAtlas(spec: Readonly<AtlasSpec>, bytes: Uint8Array): Atlas {
  return buildAtlas(spec, bytes);
}
