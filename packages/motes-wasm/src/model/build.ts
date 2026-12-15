import { createRng } from "../functions.ts";
import type { Rng } from "../functions.ts";
import type {
  AgentData,
  LayerData,
  LayerSpec,
  ModelWorld,
  ParameterSpec,
  ParameterValue,
  SpaceDescription,
  Values,
} from "../models.ts";
import { createAtlas } from "../atlas.ts";
import type { Atlas, AtlasAccess, TierCouplingSpec } from "../atlas.ts";
import {
  createCubicLattice,
  createGeodesicSphere,
  createRingSystemSpace,
  createSmallWorld,
  createTopopolisSpace,
} from "../space.ts";
import type { Neighbourhood, Space, TopopolisSpace } from "../space.ts";
import { createWorld } from "../world.ts";
import type {
  Context,
  FieldSpec,
  Mote as EngineMote,
  SpawnInit,
  SystemSpec,
  World,
  WorldSpec,
} from "../world.ts";
import type { FieldRef, Fields, SpaceSize } from "./types.ts";
import { inFrame, kindOf, refuse, withValues } from "./frame.ts";
import type {
  Access,
  CouplingDeclaration,
  Declaration,
  Frame,
  KindDeclaration,
  SpaceDeclaration,
  TierDeclaration,
} from "./frame.ts";
import { handleOf } from "./motes.ts";
import { Work, indicesBelow } from "./work.ts";

const ONE_TICK = 1;
const NONE = 0;
/** The least size of an axis, in cells. */
const MIN_SIZE = 1;

/**
 * Checks a value against a parameter's declaration.
 * @param id - The model's id.
 * @param name - The parameter's name.
 * @param spec - Its declaration.
 * @param value - The value.
 * @throws RangeError when the value is not one the parameter allows.
 */
export function checkValue(
  id: string,
  name: string,
  spec: Readonly<ParameterSpec>,
  value: ParameterValue,
): void {
  const fail = (reason: string): RangeError => new RangeError(`${id}.${name}: ${reason}`);
  if (spec.kind === "choice") {
    if (!spec.choices.includes(value)) {
      throw fail(`${String(value)} is not one of the choices`);
    }

    return;
  }
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw fail("a number is required");
  }
  if (spec.kind === "integer" && !Number.isInteger(value)) {
    throw fail("an integer is required");
  }
  if (value < spec.min || value > spec.max) {
    throw fail(`${String(value)} is outside [${String(spec.min)}, ${String(spec.max)}]`);
  }
}

/**
 * Chosen values over the defaults, each checked, in declaration order.
 * @param declaration - The declaration.
 * @param chosen - The chosen values.
 * @returns A value for every parameter.
 * @throws RangeError for a value out of range or a name that is no parameter.
 */
function resolveValues(declaration: Readonly<Declaration>, chosen: Values): Values {
  const values: Record<string, ParameterValue> = {};
  for (const [name, spec] of declaration.parameters) {
    const value = chosen[name] ?? declaration.defaults.get(name);
    if (value === undefined) {
      throw new RangeError(`${declaration.id}.${name} has no default and no chosen value`);
    }
    checkValue(declaration.id, name, spec, value);
    values[name] = value;
  }
  const unknown = Object.keys(chosen).find((name) => !declaration.parameters.has(name));
  if (unknown !== undefined) {
    throw new RangeError(`${declaration.id} has no parameter ${unknown}`);
  }

  return values;
}

/**
 * Whether a value names a neighbourhood.
 * @param value - Any parameter value.
 * @returns True for `"moore"` and `"von-neumann"`.
 */
function isNeighbourhood(value: ParameterValue | undefined): value is Neighbourhood {
  return value === "moore" || value === "von-neumann";
}

/**
 * What the size of an axis is for some values.
 * @param size - A number, a parameter or a function of the parameters.
 * @param values - The values of the world being built.
 * @returns The number, or the value the parameter has, which is not yet checked to be one.
 */
function sizeOf(size: SpaceSize, values: Values): ParameterValue | undefined {
  if (typeof size === "number") {
    return size;
  }

  return typeof size === "function" ? size() : values[size.name];
}

/**
 * The layers a declaration describes, for some values: each end of a range evaluated.
 * @param declaration - The declaration.
 * @param values - The values of the world being built, or the defaults.
 * @returns The layers as a registered model lists them.
 * @throws RangeError when an end is not a number or the low end is not below the high end.
 */
export function layersOf(declaration: Readonly<Declaration>, values: Values): LayerSpec[] {
  return declaration.layers.map((layer) => {
    if (layer.range === "auto") {
      return { ...layer, range: "auto" };
    }
    const [low, high] = layer.range.map((bound) => {
      const value = withValues(values, () => sizeOf(bound, values));
      if (typeof value !== "number") {
        throw new RangeError(`an end of the range of the ${layer.label} layer is not a number`);
      }

      return value;
    });
    if (low === undefined || high === undefined || !(low < high)) {
      throw new RangeError(
        `the range of the ${layer.label} layer has its low end ${String(low)} at or above its high end ${String(high)}`,
      );
    }

    return { ...layer, range: [low, high] };
  });
}

/** The canonical geometry of a topopolis, which a declared topopolis takes with its own counts. */
const CANONICAL_RING = {
  braidRadiusAu: 0.08,
  orbitRadiusAu: 1,
  segmentLengthMiles: 560,
  strands: 3,
  tubeRadiusMiles: 56,
  twists: 2,
} as const;

/**
 * A count a space declares, for some values.
 * @param what - What it counts, for an error.
 * @param size - A number, a parameter or a function of the parameters.
 * @param values - The values of the world being built.
 * @returns The count.
 * @throws RangeError when it is not a whole number of at least 1.
 */
function wholeCount(what: string, size: SpaceSize, values: Values): number {
  const value = withValues(values, () => sizeOf(size, values));
  if (typeof value !== "number" || !Number.isInteger(value) || value < MIN_SIZE) {
    throw new RangeError(
      `the ${what} is a whole number of at least ${String(MIN_SIZE)}, not ${String(value)}`,
    );
  }

  return value;
}

/**
 * Whether a space is a topopolis.
 * @param space - A space.
 * @returns True for a topopolis.
 */
function isTopopolis(space: Space | undefined): space is TopopolisSpace {
  return space !== undefined && "decode" in space && "dockSegment" in space;
}

/**
 * The space a tier declares, for some values.
 * @param id - The model's id, for an error.
 * @param given - The tier's space as declared.
 * @param values - The values of the world being built.
 * @param seed - The world's seed, which a network's stream is derived from.
 * @param built - The spaces of the tiers built so far, by index, which a ring system's ring is.
 * @returns The space and its axis sizes, which are empty for anything but a lattice.
 * @throws Error when the tier has no space.
 */
function spaceOf(
  id: string,
  given: SpaceDeclaration | undefined,
  values: Values,
  seed: number,
  built: ReadonlyMap<number, Space>,
): { readonly space: Space; readonly sizes: readonly number[] } {
  if (given === undefined) {
    throw new Error(`${id} has no space: declare one with torus, bounded or space`);
  }
  if (given.shape === "sphere") {
    return { sizes: [], space: createGeodesicSphere({ frequency: wholeCount("frequency of the sphere", given.frequency, values) }) };
  }
  if (given.shape === "topopolis") {
    return {
      sizes: [],
      space: createTopopolisSpace({
        ...CANONICAL_RING,
        axialCells: wholeCount("axial cells of the topopolis", given.axial, values),
        circumferentialCells: wholeCount("circumferential cells of the topopolis", given.circumferential, values),
        radialShells: wholeCount("shells of the topopolis", given.shells, values),
        segments: wholeCount("segments of the topopolis", given.segments, values),
      }),
    };
  }
  if (given.shape === "ringSystem") {
    const ring = built.get(given.ring);
    if (!isTopopolis(ring)) {
      throw new RangeError(`the ring of ${given.star} is not a topopolis`);
    }

    return {
      sizes: [],
      space: createRingSystemSpace({
        planets: given.bodies.map((body) => ({
          angularVelocityRadPerTick: body.speed,
          bodyKind: body.bodyKind,
          initialAngleRad: body.angle,
          name: body.name,
          semiMajorAu: body.au,
          zAu: 0,
        })),
        ring,
        sectors: given.sectors,
        spin: given.spin,
        starName: given.star,
      }),
    };
  }
  if (given.shape === "smallWorld") {
    const count = (what: string, size: SpaceSize): number => {
      const value = withValues(values, () => sizeOf(size, values));
      if (typeof value !== "number") {
        throw new RangeError(`the ${what} of the network is not a number`);
      }

      return value;
    };

    return {
      sizes: [],
      space: createSmallWorld({
        nodes: count("nodes", given.nodes),
        reach: count("reach", given.reach),
        rewiring: count("rewiring", given.rewiring),
        seed: (seed ^ given.salt) >>> 0,
      }),
    };
  }
  const sizes = given.sizes.map((size) => {
    const value = withValues(values, () => sizeOf(size, values));
    if (typeof value !== "number") {
      throw new RangeError("a size of the space is not a number");
    }
    if (!Number.isInteger(value) || value < MIN_SIZE) {
      throw new RangeError(
        `a size of the space is a whole number of at least ${String(MIN_SIZE)}, not ${String(value)}`,
      );
    }

    return value;
  });
  const neighbourhood =
    typeof given.neighbourhood === "string"
      ? given.neighbourhood
      : values[given.neighbourhood.name];
  if (!isNeighbourhood(neighbourhood)) {
    throw new RangeError("the neighbourhood is neither moore nor von-neumann");
  }
  const wrap = typeof given.wrap === "function" ? withValues(values, given.wrap) : given.wrap;

  return {
    sizes,
    space: createCubicLattice(
      sizes.map((size) => ({ size, wrap })),
      neighbourhood,
    ),
  };
}

/**
 * The space of every tier, a ring system's after the ring it is built around.
 * @param declaration - The declaration.
 * @param values - The values of the world being built.
 * @param seed - The world's seed.
 * @returns Each tier's space and axis sizes, by index.
 */
function tierSpacesOf(
  declaration: Readonly<Declaration>,
  values: Values,
  seed: number,
): readonly { readonly space: Space; readonly sizes: readonly number[] }[] {
  const built = new Map<number, Space>();
  const described = new Map<number, { readonly space: Space; readonly sizes: readonly number[] }>();
  const order = declaration.tiers
    .map((tier, index) => ({ index, tier }))
    .toSorted((a, b) => Number(a.tier.space?.shape === "ringSystem") - Number(b.tier.space?.shape === "ringSystem"));
  for (const { index, tier } of order) {
    const space = spaceOf(declaration.id, tier.space, values, seed, built);
    built.set(index, space.space);
    described.set(index, space);
  }

  return declaration.tiers.map((_tier, index) => {
    const space = described.get(index);
    if (space === undefined) {
      throw new Error(`tier ${String(index)} has no space`);
    }

    return space;
  });
}

/** The mote and context of the rule being computed, which the rule frame's access reads. */
interface Visit {
  readonly mote: EngineMote;
  readonly context: Context;
  readonly kind: string;
}

/**
 * What a rule may do: act through the engine's context, on the visited mote or on others.
 * @param visit - The current visit.
 * @returns The access.
 */
function ruleAccess(visit: () => Readonly<Visit>): Access {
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
    occupants: (kind, cell) => visit().context.occupants(kind, cell),
    position: (kind, slot) => visited("the position of a free mote", kind, slot).position,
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

/** What the setup, the metrics and the reading of layers do to one tier of a built world, whether it is a world of its own or a tier of an atlas. */
interface TierStore {
  readonly read: (kind: string, slot: number, field: string) => number;
  readonly write: (kind: string, slot: number, field: string, value: number) => void;
  readonly count: (kind: string) => number;
  readonly total: (kind: string, field: string) => number;
  readonly slots: (kind: string) => readonly number[];
  readonly positionOf: (kind: string, slot: number) => readonly number[];
  readonly occupants: (kind: string, cell: number) => readonly number[];
  readonly spawn: (kind: string, init: SpawnInit) => void;
  readonly woken: () => readonly number[];
  readonly addFocus: (id: number, centre: number, radius: number) => void;
}

/**
 * The one tier of a world of its own.
 * @param world - The world.
 * @returns The tier.
 */
function worldStore(world: Readonly<World>): TierStore {
  return {
    addFocus: (id, centre, radius) => {
      world.addFocus(id, centre, radius);
    },
    count: (kind) => world.count(kind),
    occupants: (kind, cell) => world.occupants(kind, cell),
    positionOf: (kind, slot) => world.positionOf(kind, slot),
    read: (kind, slot, field) => world.read(kind, slot, field),
    slots: (kind) => world.slots(kind),
    spawn: (kind, init) => {
      world.spawn(kind, init);
    },
    total: (kind, field) => world.total(kind, field),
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
function atlasStore(atlas: Readonly<Atlas>, tier: number): TierStore {
  return {
    addFocus: (id, centre, radius) => {
      atlas.tierAddFocus(tier, id, centre, radius);
    },
    count: (kind) => atlas.tierCountOf(tier, kind),
    occupants: (kind, cell) => atlas.tierOccupants(tier, kind, cell),
    positionOf: (kind, slot) => atlas.tierPositionOf(tier, kind, slot),
    read: (kind, slot, field) => atlas.tierRead(tier, kind, slot, field),
    slots: (kind) => atlas.tierSlots(tier, kind),
    spawn: (kind, init) => {
      atlas.tierSpawn(tier, kind, init);
    },
    total: (kind, field) => atlas.tierTotal(tier, kind, field),
    woken: () => atlas.tierWokenCells(tier),
    write: (kind, slot, field, value) => {
      atlas.tierWrite({ field, kind, slot, tier }, value);
    },
  };
}

/**
 * What the setup and the metrics may do: act on the world from outside any system, each kind in its own tier.
 * @param declaration - The declaration, whose kinds name their tiers.
 * @param tiers - Each tier of the built world, by index.
 * @param tick - The world's tick.
 * @param stream - The setup's stream, or `undefined` where no draw is allowed.
 * @param setupTier - The tier whose setup is running, or `undefined` in metrics, where nothing may change.
 * @returns The access.
 */
function worldAccess(
  declaration: Readonly<Declaration>,
  tiers: readonly TierStore[],
  tick: () => number,
  stream: Rng | undefined,
  setupTier: number | undefined,
): Access {
  const where = "in the setup";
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
    occupants: (kind, cell) => of(kind).occupants(kind, cell),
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
function couplingAccess(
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
    occupants: () => refuse("occupants", where),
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
function generatorAccess(): Access {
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
    occupants: () => refused("occupants"),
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

/**
 * The fields of a kind with each generator given the world's seed and run in a frame that allows only what a generator may do.
 * @param kind - The kind.
 * @param frame - The frame a generator runs in.
 * @param seed - The world's seed.
 * @returns The fields, the stored ones as declared.
 */
function generatedFields(
  kind: Readonly<KindDeclaration>,
  frame: Readonly<Frame>,
  seed: number,
): Fields {
  // A generator has a budget of its own for each cell it computes, since it runs when something first looks at its chunk, in no tick of its own.
  const generating: Frame = { ...frame, generating: kind.name, work: new Work() };

  return Object.fromEntries(
    Object.entries(kind.fields).map(([name, field]): [string, FieldSpec] => {
      const { generator } = field;

      return [
        name,
        generator === undefined
          ? field
          : {
              ...field,
              generator: {
                chunkSize: generator.chunkSize,
                generate: (cell, space, given) => {
                  generating.work.reset();

                  return inFrame(generating, () => generator.generate(cell, space, given));
                },
                seed,
              },
            },
      ];
    }),
  );
}

/**
 * Returns the shared chunk size when every field of a patch kind is generated with one chunk size.
 * @param kind - The kind declaration.
 * @returns The chunk size, or undefined when dense storage is needed.
 */
function sparseChunkSize(kind: Readonly<KindDeclaration>): number | undefined {
  if (!kind.anchored) {
    return undefined;
  }
  const specs = Object.values(kind.fields);
  if (specs.length === 0) {
    return undefined;
  }
  const first = specs[0]?.generator?.chunkSize;
  if (first === undefined) {
    return undefined;
  }

  return specs.every((spec) => spec.generator?.chunkSize === first) ? first : undefined;
}

/** What a built world runs on: one world, or an atlas of tiers. */
interface Engine {
  readonly tiers: readonly TierStore[];
  readonly tick: () => number;
  readonly step: () => void;
  readonly serialise: () => Uint8Array;
  readonly load: (bytes: Uint8Array) => void;
}

/**
 * The engine's specification of a tier's world.
 * @param declaration - The declaration.
 * @param tier - The tier's index.
 * @param frame - The frame the tier's rules run in.
 * @param generating - The frame the tier's generators run in.
 * @param seed - The world's seed.
 * @param visiting - Records the visit a rule makes before it runs.
 * @returns The specification.
 */
function tierSpec(
  declaration: Readonly<Declaration>,
  tier: Readonly<TierDeclaration>,
  index: number,
  frame: Readonly<Frame>,
  generating: Readonly<Frame>,
  visiting: (visit: Visit) => void,
): WorldSpec {
  return {
    kinds: [...declaration.kinds.values()]
      .filter((kind) => kind.tier === index)
      .map((kind) => {
        const chunkSize = sparseChunkSize(kind);

        return {
          anchored: kind.anchored,
          ...(chunkSize === undefined ? {} : { chunkSize }),
          fields: generatedFields(kind, generating, frame.seed),
          name: kind.name,
        };
      }),
    seed: frame.seed,
    space: frame.space,
    systems: tier.rules.map(
      (rule): SystemSpec => ({
        kind: rule.kind,
        mode: rule.mode,
        name: rule.name,
        period: rule.period,
        ...(rule.halo === undefined ? {} : { scope: { halo: rule.halo, mode: "active" } }),
        run: (mote, context) => {
          visiting({ context, kind: rule.kind, mote });
          inFrame(frame, () => {
            rule.run(handleOf(declaration, rule.kind, mote.slot));
          });
        },
      }),
    ),
  };
}

/**
 * Builds a world from a declaration: one world, or an atlas of its tiers coupled as declared.
 * @param declaration - The declaration.
 * @param seed - The seed.
 * @param chosen - Values over the defaults.
 * @returns The world.
 */
export function buildWorld(
  declaration: Readonly<Declaration>,
  seed: number,
  chosen: Values,
): ModelWorld {
  const values = resolveValues(declaration, chosen);
  const seed32 = seed >>> 0;
  const described = tierSpacesOf(declaration, values, seed32);
  const tierSpaces = described.map((tier) => tier.space);
  let visit: Visit | undefined;
  const work = new Work();
  const access = ruleAccess(() => {
    if (visit === undefined) {
      throw new Error("no rule is running");
    }

    return visit;
  });
  const frameOf = (tier: number): Frame => {
    const space = tierSpaces[tier];
    if (space === undefined) {
      throw new RangeError(`the world has no tier ${String(tier)}`);
    }

    return { access, declaration, seed: seed32, space, tierSpaces, values, work };
  };
  const specs = declaration.tiers.map((tier, index) =>
    tierSpec(
      declaration,
      tier,
      index,
      frameOf(index),
      { ...frameOf(index), access: generatorAccess() },
      (next) => {
        visit = next;
      },
    ),
  );
  const engine = engineOf(declaration, specs, frameOf);
  for (const [index, tier] of declaration.tiers.entries()) {
    const { setup } = tier;
    if (setup !== undefined) {
      const stream = createRng((seed32 ^ setup.salt) >>> 0);
      work.reset();
      inFrame(
        { ...frameOf(index), access: worldAccess(declaration, engine.tiers, engine.tick, stream, index) },
        setup.run,
      );
    }
  }
  const readFrame: Frame = {
    ...frameOf(0),
    access: worldAccess(declaration, engine.tiers, engine.tick, undefined, undefined),
  };
  let disposed = false;
  const live = (): Engine => {
    if (disposed) {
      throw new Error("the world is disposed");
    }

    return engine;
  };
  // Each tick has a work budget of its own, so the count starts again before each one.
  const advance = (ticks: number): void => {
    if (!Number.isSafeInteger(ticks) || ticks < NONE) {
      throw new RangeError(`cannot run ${String(ticks)} ticks`);
    }
    for (let done = NONE; done < ticks; done += ONE_TICK) {
      work.reset();
      live().step();
    }
  };
  const storeOf = (kind: string): TierStore => {
    const store = live().tiers[kindOf(declaration, kind).tier];
    if (store === undefined) {
      throw new RangeError(`the world has no tier of ${kind}`);
    }

    return store;
  };
  const layers = layersOf(declaration, values);
  const agentLayers = declaration.agentLayers.map((layer) => ({ ...layer }));
  const layerData = (kind: string, field: string): LayerData => {
    const { anchored } = kindOf(declaration, kind);
    const store = storeOf(kind);
    const slots = [...store.slots(kind)];
    const positions: number[] = [];
    const column = Float64Array.from(slots, (slot) => {
      if (!anchored) {
        positions.push(...store.positionOf(kind, slot));
      }

      return store.read(kind, slot, field);
    });

    return { anchored, positions: Float64Array.from(positions), slots, values: column };
  };
  const agentData = (index: number): AgentData => {
    const layer = agentLayers[index];
    if (layer === undefined) {
      throw new RangeError(`no agent layer ${String(index)} of ${String(agentLayers.length)}`);
    }
    const store = storeOf(layer.kind);
    const slots = Uint32Array.from(store.slots(layer.kind));
    const read = (field: string): number[] =>
      Array.from(slots, (slot) => store.read(layer.kind, slot, field));

    return {
      colour: Float64Array.from(layer.colour.by === "field" ? read(layer.colour.field) : []),
      heading: Float64Array.from(
        Array.from(slots, (slot) =>
          (layer.heading ?? []).map((field) => store.read(layer.kind, slot, field)),
        ).flat(),
      ),
      positions: Float64Array.from(
        Array.from(slots, (slot) => store.positionOf(layer.kind, slot)).flat(),
      ),
      size: Float64Array.from(layer.size === undefined ? [] : read(layer.size.field)),
      slots,
    };
  };
  const describeSpace = (tier: number): SpaceDescription => {
    const found = described[tier];
    if (found === undefined) {
      throw new RangeError(`tier ${String(tier)} is out of range`);
    }
    const { sizes, space } = found;

    return {
      axisSizes: [...sizes],
      cellCount: space.cellCount,
      centres: Float64Array.from(
        indicesBelow(space.cellCount).flatMap((cell) => space.centreOf(cell)),
      ),
      dimensions: space.dimensions,
      spaceKind: space.kind(),
    };
  };
  const [shown] = tierSpaces;
  if (shown === undefined) {
    throw new Error(`${declaration.id} has no tiers`);
  }

  return {
    agentData,
    agentLayers,
    cellContaining: (point) => shown.cellContaining(point),
    get id() {
      return declaration.id;
    },
    inspectSegmentCell: () => {
      throw new RangeError("segment cell inspection is only available for registered multi-tier models");
    },
    layerBytes: (kind, field) => Uint8Array.from(layerData(kind, field).values),
    layerData,
    layers,
    metrics: () =>
      inFrame(readFrame, () => {
        live();
        work.reset();

        return Object.fromEntries(
          [...declaration.metrics].map(([name, report]) => [name, report()]),
        );
      }),
    orbitalFrame: () => undefined,
    restore: (bytes) => {
      live().load(bytes);
    },
    run: advance,
    get seed() {
      return seed32;
    },
    segmentFrame: () => undefined,
    serialise: () => live().serialise(),
    space: () => describeSpace(0),
    step: (ticks = ONE_TICK) => {
      advance(ticks);
    },
    [Symbol.dispose]: () => {
      disposed = true;
    },
    get tick() {
      return live().tick();
    },
    tierCount: () => declaration.tiers.length,
    tierSpace: describeSpace,
    values,
  };
}

/**
 * The engine a declaration runs on: one world for a model of one world, an atlas with the declared couplings for a model of tiers.
 * @param declaration - The declaration.
 * @param specs - Each tier's world, by index.
 * @param frameOf - The frame of a tier, which a coupling's hooks run in as the child's.
 * @returns The engine.
 */
function engineOf(
  declaration: Readonly<Declaration>,
  specs: readonly WorldSpec[],
  frameOf: (tier: number) => Frame,
): Engine {
  const [only] = specs;
  if (specs.length === 1 && declaration.couplings.length === 0 && only !== undefined) {
    const world = createWorld(only);

    return {
      load: (bytes) => {
        world.load(bytes);
      },
      serialise: () => world.serialise(),
      step: () => {
        world.step();
      },
      tick: () => world.tick,
      tiers: [worldStore(world)],
    };
  }
  const hook =
    (coupling: Readonly<CouplingDeclaration>, run: () => void) =>
    (access: Readonly<AtlasAccess>, tick: number): void => {
      const frame = frameOf(coupling.child);
      frame.work.reset();
      inFrame({ ...frame, access: couplingAccess(declaration, access, tick) }, run);
    };
  const couplings = declaration.couplings.map(
    (coupling): TierCouplingSpec => ({
      childTier: coupling.child,
      ledgers: coupling.ledgers.map(([parent, child]) => ({
        childField: child.field,
        childKind: child.kind,
        parentField: parent.field,
        parentKind: parent.kind,
        quantum: ledgerQuantum(declaration, parent, child),
      })),
      name: coupling.name,
      parentTier: coupling.parent,
      periodRatio: coupling.period,
      syncDown: hook(coupling, coupling.down),
      syncUp: hook(coupling, coupling.up),
    }),
  );
  const atlas = createAtlas({ couplings, tiers: specs });

  return {
    load: (bytes) => {
      atlas.load(bytes);
    },
    serialise: () => atlas.serialise(),
    step: () => {
      atlas.step();
    },
    tick: () => atlas.tick,
    tiers: specs.map((_spec, index) => atlasStore(atlas, index)),
  };
}

/**
 * The quantum a ledger keeps: the one both of its conserved fields have.
 * @param declaration - The declaration.
 * @param parent - The parent's field.
 * @param child - The child's field.
 * @returns The quantum.
 * @throws RangeError unless both fields are conserved with one quantum.
 */
function ledgerQuantum(
  declaration: Readonly<Declaration>,
  parent: Readonly<FieldRef>,
  child: Readonly<FieldRef>,
): number {
  const quantumOf = (field: Readonly<FieldRef>): number | undefined =>
    kindOf(declaration, field.kind).fields[field.field]?.quantum;
  const [high, low] = [quantumOf(parent), quantumOf(child)];
  if (high === undefined || high !== low) {
    throw new RangeError(
      `a ledger joins conserved fields of one quantum, not ${parent.kind}.${parent.field} and ${child.kind}.${child.field}`,
    );
  }

  return high;
}
