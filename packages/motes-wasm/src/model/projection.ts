import { toEngineJson } from "../json.ts";
import type {
  AgentLayerSpec,
  OrbitalBodySnapshot,
  OrbitalFrame,
  SegmentAgentData,
  SegmentFrame,
  SpaceView,
} from "../models.ts";
import { spaceHandle } from "../space.ts";
import type { Space, TopopolisCoord, TopopolisSpace } from "../space.ts";
import type { TierStore } from "./access.ts";
import { kindOf } from "./frame.ts";
import type { Declaration, KindDeclaration, ProjectionDeclaration } from "./frame.ts";
import { isTopopolis } from "./spaces.ts";
import type { FieldRef } from "./types.ts";
import { indicesBelow } from "./work.ts";

/** The smallest share of a ring a strand holds, in segments. */
const LEAST_STRAND = 1;
const HALF = 2;

/** What a projection reads of the built world. */
export interface ProjectionSource {
  readonly declaration: Readonly<Declaration>;
  readonly agentLayers: readonly AgentLayerSpec[];
  /** Each tier's space, by index. */
  readonly spaces: readonly Space[];
  /** Each tier's store, by index; throws once the world is disposed. */
  readonly tiers: () => readonly TierStore[];
  readonly tick: () => number;
  /** Runs a reader where reporters read the world as metrics do, with a work budget of its own. */
  readonly reading: <T>(read: () => T) => T;
}

/** A tier's views of its topopolis ring, as a registered model's world gives them. */
export type Projection = Pick<SpaceView, "inspectSegmentCell" | "orbitalFrame" | "segmentFrame">;

/** A tier whose space is a topopolis. */
interface TopopolisTier {
  readonly index: number;
  readonly space: TopopolisSpace;
}

/**
 * The tier a world's view is of: the ring its projection declares, else the tier of the kind its first layer draws, else the first tier. A star system is drawn about its ring, so its ring stands for it.
 * @param declaration - The declaration.
 * @returns The tier's index.
 */
export function primaryTier(declaration: Readonly<Declaration>): number {
  if (declaration.projection !== undefined) {
    return declaration.projection.ring;
  }
  const [first] = declaration.layers;
  const tier = first === undefined ? 0 : kindOf(declaration, first.kind).tier;

  return ringOf(declaration, tier) ?? tier;
}

/**
 * The tier a layer of a kind is drawn on: the kind's own, except that the window of a ring is drawn as the segments of the ring it simulates.
 * @param declaration - The declaration.
 * @param kind - The kind's name.
 * @returns The tier's index.
 * @throws RangeError when the model has no such kind.
 */
export function drawnTier(declaration: Readonly<Declaration>, kind: string): number {
  const { tier } = kindOf(declaration, kind);
  const { projection } = declaration;

  return projection?.window?.tier === tier ? projection.ring : tier;
}

/**
 * The ring a tier's orbital frame is about: the tier itself when it is a topopolis, and the ring a star system lies around.
 * @param declaration - The declaration.
 * @param tier - The tier's index.
 * @returns The ring's index, `undefined` for a tier of any other space.
 */
export function ringOf(declaration: Readonly<Declaration>, tier: number): number | undefined {
  const space = declaration.tiers[tier]?.space;
  if (space?.shape === "ringSystem") {
    return space.ring;
  }

  return space?.shape === "topopolis" ? tier : undefined;
}

/**
 * The projection declared for a ring: none for a ring other than the one the model's projection is of, which is drawn as a ring without a projection is.
 * @param declaration - The declaration.
 * @param ring - The ring's index.
 * @returns The projection.
 */
function projectionFor(
  declaration: Readonly<Declaration>,
  ring: number,
): ProjectionDeclaration | undefined {
  return declaration.projection?.ring === ring ? declaration.projection : undefined;
}

/**
 * Something by its index.
 * @param items - The items.
 * @param index - The index.
 * @returns The item.
 * @throws RangeError when there is none.
 */
function itemAt<T>(items: readonly T[], index: number): T {
  const item = items[index];
  if (item === undefined) {
    throw new RangeError(`the world has no tier ${String(index)}`);
  }

  return item;
}

/**
 * The ring views of a tier: of a topopolis its segments and its orbital frame, of a star system the orbital frame about its ring, and the refusals of any other space.
 * @param source - What to read.
 * @param tier - The tier's index.
 * @returns The views.
 */
export function projectionOf(source: Readonly<ProjectionSource>, tier: number): Projection {
  const { declaration } = source;
  const index = ringOf(declaration, tier);
  const space = index === undefined ? undefined : source.spaces[index];
  const undrawn: Projection = {
    inspectSegmentCell: () => {
      throw new RangeError("model does not support segment inspection");
    },
    orbitalFrame: () => undefined,
    segmentFrame: () => undefined,
  };
  if (index === undefined || !isTopopolis(space)) {
    return undrawn;
  }
  const ring = { index, space };
  const system = index === tier ? systemTier(declaration, index) : tier;

  return {
    ...(index === tier ? segmentViews(source, ring) : undrawn),
    orbitalFrame: () => source.reading(() => orbitalFrame(source, ring, system)),
  };
}

/**
 * The ring's segment that a segment of the window simulates: the same one when the ring is its own window.
 * @param projection - The ring's projection, if it has one.
 * @param local - The window's segment.
 * @returns The ring's segment.
 */
function ringSegment(
  projection: Readonly<ProjectionDeclaration> | undefined,
  local: number,
): number {
  return projection?.window?.segment(local) ?? local;
}

/**
 * The tier whose bodies a ring's orbital frame shows: the star system around the ring.
 * @param declaration - The declaration.
 * @param ring - The ring's tier.
 * @returns Its index, `undefined` when the ring lies in no star system.
 */
function systemTier(declaration: Readonly<Declaration>, ring: number): number | undefined {
  const index = declaration.tiers.findIndex(
    ({ space }) => space?.shape === "ringSystem" && space.ring === ring,
  );

  return index < 0 ? undefined : index;
}

function orbitalFrame(
  source: Readonly<ProjectionSource>,
  ring: Readonly<TopopolisTier>,
  system: number | undefined,
): OrbitalFrame {
  const { declaration, spaces } = source;
  const projection = projectionFor(declaration, ring.index);
  const tiers = source.tiers();
  const window = projection?.window;
  const windowSpace = window === undefined ? undefined : spaces[window.tier];
  const focusSegment = isTopopolis(windowSpace)
    ? ringSegment(projection, Math.floor(windowSpace.spec.segments / HALF))
    : undefined;
  const frame = spaceHandle(ring.space).orbitalFrame(
    spaceHandle(itemAt(spaces, system ?? ring.index)),
    toEngineJson({
      focusParameter: projection?.focus,
      focusSegment,
      signals: (system === undefined ? [] : itemAt(tiers, system).signals()).map((signal) => ({
        channel: signal.channel,
        intensity: signal.payload[0],
        source: signal.source,
        target: signal.target,
      })),
      tick: source.tick(),
      woken: itemAt(tiers, ring.index).woken(),
    }),
  );
  const { alert, population, temperature } = projection?.readings ?? {};
  const readings: readonly (readonly ["tempK" | "alert" | "population", FieldRef])[] = [
    ...(temperature === undefined ? [] : [["tempK", temperature] as const]),
    ...(alert === undefined ? [] : [["alert", alert] as const]),
    ...(population === undefined ? [] : [["population", population] as const]),
  ];
  if (system === undefined || readings.length === 0) {
    return frame;
  }
  const store = itemAt(tiers, system);

  return {
    ...frame,
    bodies: frame.bodies.map((body): OrbitalBodySnapshot => ({
      ...body,
      ...Object.fromEntries(
        readings.map(([name, { field, kind }]) => [name, store.read(kind, body.id, field)]),
      ),
    })),
  };
}

/**
 * The kind whose field a layer of a segment shows: the one named, else the first patch kind with such a field, the window's before the ring's.
 * @param declaration - The declaration.
 * @param tiers - The tiers a segment shows, the finest first.
 * @param layer - The field.
 * @param named - The kind's name, when it is given.
 * @returns The kind.
 * @throws RangeError when no such kind has the field.
 */
function layerKind(
  declaration: Readonly<Declaration>,
  tiers: readonly number[],
  layer: string,
  named: string | undefined,
): KindDeclaration {
  const candidates =
    named === undefined
      ? tiers.flatMap((tier) =>
          [...declaration.kinds.values()].filter((kind) => kind.anchored && kind.tier === tier),
        )
      : [kindOf(declaration, named)];
  const found = candidates.find((kind) => layer in kind.fields);
  if (found === undefined) {
    throw new RangeError(
      `${candidates.map((kind) => kind.name).join(" and ")} has no field ${layer}`,
    );
  }

  return found;
}

/**
 * The cell of a segment another resolution's cell lies in.
 * @param cell - The cell, whose coordinates are of a grid of `fine`.
 * @param fine - The space the cell's coordinates are of.
 * @param coarse - The space the cell is wanted in.
 * @returns The coordinates in the other space's segment.
 */
function rescaled(
  cell: Readonly<TopopolisCoord>,
  fine: Readonly<TopopolisSpace>,
  coarse: Readonly<TopopolisSpace>,
): TopopolisCoord {
  const scale = (value: number, from: number, to: number): number =>
    Math.floor((value * to) / from);

  return {
    axial: scale(cell.axial, fine.spec.axialCells, coarse.spec.axialCells),
    circ: scale(cell.circ, fine.spec.circumferentialCells, coarse.spec.circumferentialCells),
    segment: cell.segment,
    shell: scale(cell.shell, fine.spec.radialShells, coarse.spec.radialShells),
  };
}

function segmentViews(
  source: Readonly<ProjectionSource>,
  ring: Readonly<TopopolisTier>,
): Pick<Projection, "inspectSegmentCell" | "segmentFrame"> {
  const { declaration, spaces } = source;
  const projection = projectionFor(declaration, ring.index);
  const declared = projection?.window;
  const windowIndex = declared?.tier ?? ring.index;
  const window = spaces[windowIndex];
  if (!isTopopolis(window)) {
    throw new RangeError(`the window of ${declaration.id} is not a topopolis`);
  }
  const { segments, strands } = ring.space.spec;
  const checked = (segment: number): number => {
    if (!Number.isSafeInteger(segment) || segment < 0 || segment >= segments) {
      throw new RangeError(`segment ${String(segment)} out of range 0..${String(segments)}`);
    }

    return segment;
  };
  const localOf = (segment: number): number | undefined =>
    declared === undefined
      ? segment
      : indicesBelow(window.spec.segments).find((local) => declared.segment(local) === segment);
  // Reads a field at a cell of the segment; with no layer no cell has a value. A layer of a kind neither the window nor the ring holds has no value there, nor has a window field that says nothing of a segment outside the window.
  const reader = (
    segment: number,
    local: number | undefined,
    layer: string | undefined,
    named: string | undefined,
  ): ((cell: number) => number) => {
    if (layer === undefined) {
      return () => Number.NaN;
    }
    const kind = layerKind(declaration, [windowIndex, ring.index], layer, named);
    const at = (cell: number): TopopolisCoord => window.decode(cell);
    if (kind.anchored && kind.tier === windowIndex) {
      if (local !== undefined) {
        const store = itemAt(source.tiers(), windowIndex);

        return (cell) => store.read(kind.name, local * window.segmentStride + cell, layer);
      }
      const elsewhere = declared?.elsewhere.find(
        ([field]) => field.kind === kind.name && field.field === layer,
      );
      if (elsewhere !== undefined) {
        const [, report] = elsewhere;

        return (cell) => {
          const { axial, circ, shell } = at(cell);

          return report(segment, axial, circ, shell);
        };
      }
    } else if (kind.anchored && kind.tier === ring.index) {
      const store = itemAt(source.tiers(), ring.index);

      return (cell) =>
        store.read(
          kind.name,
          ring.space.cellId({ ...rescaled(at(cell), window, ring.space), segment }),
          layer,
        );
    }

    return () => Number.NaN;
  };
  const agentsOf = (local: number | undefined): readonly SegmentAgentData[] =>
    source.agentLayers.map((layer) => {
      const store = itemAt(source.tiers(), windowIndex);
      const slots =
        local === undefined || kindOf(declaration, layer.kind).tier !== windowIndex
          ? []
          : store.slots(layer.kind).filter((slot) => {
              const cell = window.cellContaining(store.positionOf(layer.kind, slot));

              return cell !== undefined && Math.floor(cell / window.segmentStride) === local;
            });
      const read = (field: string): readonly number[] =>
        slots.map((slot) => store.read(layer.kind, slot, field));

      return {
        colour: layer.colour.by === "field" ? read(layer.colour.field) : [],
        heading: slots.flatMap((slot) =>
          (layer.heading ?? []).map((field) => store.read(layer.kind, slot, field)),
        ),
        positions: slots.flatMap((slot) => store.positionOf(layer.kind, slot)),
        size: layer.size === undefined ? [] : read(layer.size.field),
        slots,
      };
    });

  return {
    inspectSegmentCell: (segment, layer, cell, named) =>
      source.reading(() => {
        const local = localOf(checked(segment));
        if (!Number.isSafeInteger(cell) || cell < 0 || cell >= window.segmentStride) {
          throw new RangeError(`local interior cell ${String(cell)} out of range`);
        }

        return reader(segment, local, layer, named)(cell);
      }),
    segmentFrame: (segment, layer, named) =>
      source.reading((): SegmentFrame => {
        const local = localOf(checked(segment));
        const values = indicesBelow(window.segmentStride).map(reader(segment, local, layer, named));
        const low = values.reduce((least, value) => Math.min(least, value), Infinity);
        const high = values.reduce((most, value) => Math.max(most, value), -Infinity);
        const finite = Number.isFinite(low) && Number.isFinite(high);
        const strandSegments = Math.max(LEAST_STRAND, Math.floor(segments / strands));
        const { climate, day, template } = projection ?? {};

        return {
          agents: agentsOf(local),
          axialCells: window.spec.axialCells,
          circCells: window.spec.circumferentialCells,
          ...(climate === undefined ? {} : { climateZone: climate(segment) }),
          ...(day === undefined ? {} : { dayPhase: day(segment) }),
          isFocused: local !== undefined,
          max: finite ? high : 1,
          min: finite ? low : 0,
          radialShells: window.spec.radialShells,
          segment,
          strand: Math.min(strands - 1, Math.floor(segment / strandSegments)),
          ...(template === undefined ? {} : { templateId: template(segment) }),
          tick: source.tick(),
          values,
        };
      }),
  };
}
