import type { Atlas, AtlasAccess } from "../atlas.ts";
import type { Rng } from "../functions.ts";
import type { Context, Mote as EngineMote, Signal, SpawnInit, Stroke, World } from "../world.ts";
import { kindOf, refuse } from "./frame.ts";
import type { Access, Declaration, PenChange } from "./frame.ts";

/** The mote and context of the rule being computed, which the rule frame's access reads. */
export interface Visit {
  readonly mote: EngineMote;
  readonly context: Context;
  readonly kind: string;
}

/**
 * What a rule may do: act through the engine's context, on the visited mote or on others.
 * @param visit - The current visit.
 * @returns The access.
 */
export function ruleAccess(visit: () => Readonly<Visit>): Access {
  const visited = (what: string, kind: string, slot: number): EngineMote => {
    const here = visit();
    if (here.mote.slot !== slot || here.kind !== kind) {
      refuse(what, "for the mote the rule visits");
    }

    return here.mote;
  };

  return {
    count: () => refuse("count", "in the setup and in metrics"),
    kill: (kind, slot) => {
      const here = visit();
      if (here.mote.slot === slot && here.kind === kind) {
        here.mote.kill();
      } else {
        here.context.kill(kind, slot);
      }
    },
    moveTo: (kind, slot, point) => {
      visited("moveTo", kind, slot).moveTo(point);
    },
    near: (kind, centre, radius) => visit().context.withinRadius(kind, centre, radius),
    occupants: (kind, cell) => visit().context.occupants(kind, cell),
    pen: (kind, slot, change) => {
      changePen(visited("a pen", kind, slot), change);
    },
    position: (kind, slot) => {
      const here = visit();

      return here.mote.slot === slot && here.kind === kind
        ? here.mote.position
        : here.context.positionOf(kind, slot);
    },
    read: (kind, slot, field) => visit().context.read(kind, slot, field),
    rng: () => visit().context.rng,
    slots: () => refuse("the list of a free kind", "in the setup and in metrics"),
    spawn: (kind, init) => {
      visit().context.spawn(kind, init);
    },
    emit: (signal) => {
      visit().context.emit(signal);
    },
    focus: () => refuse("focus", "in the setup"),
    links: (channel) => visit().context.links(channel),
    signals: () => visit().context.signalsHere(),
    tick: () => visit().context.tick,
    total: () => refuse("total", "in the setup and in metrics"),
    watermark: () => refuse("watermark", "in a coupling"),
    woken: () => refuse("the woken cells", "in the setup and in metrics"),
    transfer: (field, from, to, amount) => {
      const here = visit();
      if (field.kind !== here.kind) {
        throw new RangeError(
          `transfer moves ${field.kind}.${field.field} but the rule visits ${here.kind}`,
        );
      }
      here.context.transfer(field.field, from, to, amount);
    },
    write: (kind, slot, field, value) => {
      const here = visit();
      if (here.mote.slot === slot && here.kind === kind) {
        here.mote.set(field, value);
      } else {
        here.context.write(kind, slot, field, value);
      }
    },
  };
}

/** A mote's pen as the visited engine mote or a tier changes it. */
interface PenHolder {
  readonly penDown: () => void;
  readonly penUp: () => void;
  readonly setPenColour: (colour: number) => void;
  readonly setPenWidth: (width: number) => void;
  readonly clearDrawing: () => void;
}

/**
 * Applies a change to a pen.
 * @param holder - What holds the pen.
 * @param change - The change.
 */
function changePen(holder: Readonly<PenHolder>, change: Readonly<PenChange>): void {
  switch (change.to) {
    case "down": {
      holder.penDown();
      break;
    }
    case "up": {
      holder.penUp();
      break;
    }
    case "colour": {
      holder.setPenColour(change.colour);
      break;
    }
    case "width": {
      holder.setPenWidth(change.width);
      break;
    }
    case "clear": {
      holder.clearDrawing();
      break;
    }
  }
}

/** What the setup, the metrics and the reading of layers do to one tier of a built world, whether it is a world of its own or a tier of an atlas. */
export interface TierStore {
  readonly read: (kind: string, slot: number, field: string) => number;
  readonly write: (kind: string, slot: number, field: string, value: number) => void;
  readonly count: (kind: string) => number;
  readonly total: (kind: string, field: string) => number;
  readonly slots: (kind: string) => readonly number[];
  readonly positionOf: (kind: string, slot: number) => readonly number[];
  readonly occupants: (kind: string, cell: number) => readonly number[];
  readonly withinRadius: (
    kind: string,
    centre: readonly number[],
    radius: number,
  ) => readonly number[];
  readonly spawn: (kind: string, init: SpawnInit) => void;
  readonly woken: () => readonly number[];
  /** The signals pending in the tier, in delivery order. */
  readonly signals: () => readonly Signal[];
  readonly addFocus: (id: number, centre: number, radius: number) => void;
  readonly pen: (kind: string, slot: number, change: PenChange) => void;
  readonly strokes: () => readonly Stroke[];
}

/**
 * The one tier of a world of its own.
 * @param world - The world.
 * @returns The tier.
 */
export function worldStore(world: Readonly<World>): TierStore {
  return {
    addFocus: (id, centre, radius) => {
      world.addFocus(id, centre, radius);
    },
    count: (kind) => world.count(kind),
    occupants: (kind, cell) => world.occupants(kind, cell),
    pen: (kind, slot, change) => {
      changePen(
        {
          clearDrawing: () => {
            world.clearDrawing(kind, slot);
          },
          penDown: () => {
            world.penDown(kind, slot);
          },
          penUp: () => {
            world.penUp(kind, slot);
          },
          setPenColour: (colour) => {
            world.setPenColour(kind, slot, colour);
          },
          setPenWidth: (width) => {
            world.setPenWidth(kind, slot, width);
          },
        },
        change,
      );
    },
    positionOf: (kind, slot) => world.positionOf(kind, slot),
    read: (kind, slot, field) => world.read(kind, slot, field),
    signals: () => world.pendingSignals(),
    slots: (kind) => world.slots(kind),
    spawn: (kind, init) => {
      world.spawn(kind, init);
    },
    strokes: () => world.strokes(),
    total: (kind, field) => world.total(kind, field),
    withinRadius: (kind, centre, radius) => world.withinRadius(kind, centre, radius),
    woken: () => world.wokenCells(),
    write: (kind, slot, field, value) => {
      world.write(kind, slot, field, value);
    },
  };
}

/**
 * One tier of an atlas.
 * @param atlas - The atlas.
 * @param tier - The tier's index.
 * @returns The tier.
 */
export function atlasStore(atlas: Readonly<Atlas>, tier: number): TierStore {
  return {
    addFocus: (id, centre, radius) => {
      atlas.tierAddFocus(tier, id, centre, radius);
    },
    count: (kind) => atlas.tierCountOf(tier, kind),
    occupants: (kind, cell) => atlas.tierOccupants(tier, kind, cell),
    pen: (kind, slot, change) => {
      changePen(
        {
          clearDrawing: () => {
            atlas.tierClearDrawing(tier, kind, slot);
          },
          penDown: () => {
            atlas.tierPenDown(tier, kind, slot);
          },
          penUp: () => {
            atlas.tierPenUp(tier, kind, slot);
          },
          setPenColour: (colour) => {
            atlas.tierSetPenColour(tier, kind, slot, colour);
          },
          setPenWidth: (width) => {
            atlas.tierSetPenWidth(tier, kind, slot, width);
          },
        },
        change,
      );
    },
    positionOf: (kind, slot) => atlas.tierPositionOf(tier, kind, slot),
    read: (kind, slot, field) => atlas.tierRead(tier, kind, slot, field),
    signals: () => atlas.tierPendingSignals(tier),
    slots: (kind) => atlas.tierSlots(tier, kind),
    spawn: (kind, init) => {
      atlas.tierSpawn(tier, kind, init);
    },
    strokes: () => atlas.tierStrokes(tier),
    total: (kind, field) => atlas.tierTotal(tier, kind, field),
    withinRadius: (kind, centre, radius) => atlas.tierWithinRadius(tier, kind, centre, radius),
    woken: () => atlas.tierWokenCells(tier),
    write: (kind, slot, field, value) => {
      atlas.tierWrite({ field, kind, slot, tier }, value);
    },
  };
}

/**
 * What the setup and the metrics may do: act on the world from outside any system, each kind in its own tier.
 * @param declaration - The declaration, whose kinds name their tiers.
 * @param world - Each tier of the built world, by index, and the world's tick.
 * @param stream - The setup's stream, or `undefined` where no draw is allowed.
 * @param setupTier - The tier whose setup is running, or `undefined` in metrics, where nothing may change.
 * @returns The access.
 */
export function worldAccess(
  declaration: Readonly<Declaration>,
  world: Readonly<{ tiers: readonly TierStore[]; tick: () => number }>,
  stream: Rng | undefined,
  setupTier: number | undefined,
): Access {
  const where = "in the setup";
  const { tick, tiers } = world;
  const storeOf = (tier: number): TierStore => {
    const store = tiers[tier];
    if (store === undefined) {
      throw new RangeError(`the world has no tier ${String(tier)}`);
    }

    return store;
  };
  const of = (kind: string): TierStore => storeOf(kindOf(declaration, kind).tier);
  const writable = (what: string): void => {
    if (setupTier === undefined) {
      refuse(what, where);
    }
  };

  return {
    count: (kind) => of(kind).count(kind),
    emit: () => refuse("emit", "in a rule"),
    focus: (id, centre, radius) => {
      if (setupTier === undefined) {
        refuse("focus", where);
      }
      storeOf(setupTier).addFocus(id, centre, radius);
    },
    kill: () => refuse("die", "in a rule"),
    links: () => refuse("the links of a cell", "in a rule"),
    moveTo: () => refuse("moveTo", "in a rule"),
    near: (kind, centre, radius) => of(kind).withinRadius(kind, centre, radius),
    occupants: (kind, cell) => of(kind).occupants(kind, cell),
    pen: (kind, slot, change) => {
      if (setupTier === undefined) {
        refuse("a pen", "in a rule or the setup");
      }
      of(kind).pen(kind, slot, change);
    },
    position: (kind, slot) => of(kind).positionOf(kind, slot),
    read: (kind, slot, field) => of(kind).read(kind, slot, field),
    rng: () => stream ?? refuse("a random draw", "in a rule or the setup"),
    signals: () => refuse("the signals of a cell", "in a rule"),
    slots: (kind) => of(kind).slots(kind),
    spawn: (kind, init) => {
      writable("spawn");
      of(kind).spawn(kind, init);
    },
    tick,
    total: (kind, field) => of(kind).total(kind, field),
    transfer: () => refuse("transfer", "in a rule"),
    watermark: () => refuse("watermark", "in a coupling"),
    woken: (kind) => of(kind).woken(),
    write: (kind, slot, field, value) => {
      writable("a write");
      of(kind).write(kind, slot, field, value);
    },
  };
}

/**
 * What a coupling may do: read and write any kind of the atlas, sum a kind's field, and record watermarks, each kind in its own tier.
 * @param declaration - The declaration, whose kinds name their tiers.
 * @param access - The engine's access for the running hook.
 * @param tick - The tick the hook runs at.
 * @returns The access.
 */
export function couplingAccess(
  declaration: Readonly<Declaration>,
  access: Readonly<AtlasAccess>,
  tick: number,
): Access {
  const where = "in a rule, the setup or a metric";
  const tierOf = (kind: string): number => kindOf(declaration, kind).tier;

  return {
    count: () => refuse("count", where),
    emit: () => refuse("emit", "in a rule"),
    focus: () => refuse("focus", "in the setup"),
    kill: () => refuse("die", "in a rule"),
    links: () => refuse("the links of a cell", "in a rule"),
    moveTo: () => refuse("moveTo", "in a rule"),
    near: () => refuse("near", where),
    occupants: () => refuse("occupants", where),
    pen: () => refuse("a pen", "in a rule or the setup"),
    position: () => refuse("the position of a free mote", where),
    read: (kind, slot, field) => access.read(tierOf(kind), kind, slot, field),
    rng: () => refuse("a random draw", "in a rule or the setup"),
    signals: () => refuse("the signals of a cell", "in a rule"),
    slots: () => refuse("the list of a kind", where),
    spawn: () => refuse("spawn", "in a rule or the setup"),
    tick: () => tick,
    total: (kind, field) => access.total(tierOf(kind), kind, field),
    transfer: () => refuse("transfer", "in a rule"),
    watermark: (kind, cell, at) => {
      access.setWatermark(tierOf(kind), cell, at);
    },
    woken: () => refuse("the woken cells", where),
    write: (kind, slot, field, value) => {
      access.write({ field, kind, slot, tier: tierOf(kind) }, value);
    },
  };
}

/**
 * What a generator may do: nothing but compute from the cell, the parameters and the seed, so a chunk realised in any order, at any time, gives the same values.
 * @returns The access.
 */
export function generatorAccess(): Access {
  const where = "in a rule, the setup or a metric";
  const refused = (what: string): never => refuse(what, where);

  return {
    count: () => refused("count"),
    emit: () => refused("emit"),
    focus: () => refused("focus"),
    kill: () => refused("die"),
    links: () => refused("the links of a cell"),
    signals: () => refused("the signals of a cell"),
    watermark: () => refused("watermark"),
    woken: () => refused("the woken cells"),
    moveTo: () => refused("moveTo"),
    near: () => refused("near"),
    occupants: () => refused("occupants"),
    pen: () => refused("a pen"),
    position: () => refused("the position of a free mote"),
    read: () => refused("a read of a field"),
    rng: () => refused("a random draw"),
    slots: () => refused("the list of a free kind"),
    spawn: () => refused("spawn"),
    tick: () => refused("tick"),
    total: () => refused("total"),
    transfer: () => refused("transfer"),
    write: () => refused("a write"),
  };
}
