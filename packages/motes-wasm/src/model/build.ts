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
import { createCubicLattice, createGeodesicSphere, createSmallWorld } from "../space.ts";
import type { Neighbourhood, Space } from "../space.ts";
import { createWorld } from "../world.ts";
import type { Context, FieldSpec, Mote as EngineMote, World } from "../world.ts";
import type { Fields, SpaceSize } from "./types.ts";
import { inFrame, kindOf, refuse, withValues } from "./frame.ts";
import type { Access, Declaration, Frame, KindDeclaration } from "./frame.ts";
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

/**
 * The space a declaration describes, for some values.
 * @param declaration - The declaration.
 * @param values - The values of the world being built.
 * @param seed - The world's seed, which a network's stream is derived from.
 * @returns The space and its axis sizes, which are empty for a network.
 * @throws Error when the model has no space.
 */
function spaceOf(
  declaration: Readonly<Declaration>,
  values: Values,
  seed: number,
): { readonly space: Space; readonly sizes: readonly number[] } {
  const given = declaration.space;
  if (given === undefined) {
    throw new Error(`${declaration.id} has no space: declare one with torus, bounded or space`);
  }
  if (given.shape === "sphere") {
    const frequency = withValues(values, () => sizeOf(given.frequency, values));
    if (typeof frequency !== "number" || !Number.isInteger(frequency) || frequency < MIN_SIZE) {
      throw new RangeError(
        `the frequency of the sphere is a whole number of at least ${String(MIN_SIZE)}, not ${String(frequency)}`,
      );
    }

    return { sizes: [], space: createGeodesicSphere({ frequency }) };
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
    tick: () => visit().context.tick,
    total: () => refuse("total", "in the setup and in metrics"),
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

/**
 * What the setup and the metrics may do: act on the world from outside any system.
 * @param world - The world.
 * @param stream - The setup's stream, or `undefined` where no draw is allowed.
 * @param writable - Whether the callback may change the world.
 * @returns The access.
 */
function worldAccess(world: Readonly<World>, stream: Rng | undefined, writable: boolean): Access {
  const where = "in the setup";

  return {
    count: (kind) => world.count(kind),
    kill: () => refuse("die", "in a rule"),
    moveTo: () => refuse("moveTo", "in a rule"),
    occupants: (kind, cell) => world.occupants(kind, cell),
    position: (kind, slot) => world.positionOf(kind, slot),
    read: (kind, slot, field) => world.read(kind, slot, field),
    rng: () => stream ?? refuse("a random draw", "in a rule or the setup"),
    slots: (kind) => world.slots(kind),
    spawn: (kind, init) => {
      if (!writable) {
        refuse("spawn", where);
      }
      world.spawn(kind, init);
    },
    tick: () => world.tick,
    total: (kind, field) => world.total(kind, field),
    transfer: () => refuse("transfer", "in a rule"),
    write: (kind, slot, field, value) => {
      if (!writable) {
        refuse("a write", where);
      }
      world.write(kind, slot, field, value);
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
    kill: () => refused("die"),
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

/**
 * Builds a world from a declaration.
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
  const { space, sizes } = spaceOf(declaration, values, seed32);
  let visit: Visit | undefined;
  const work = new Work();
  const ruleFrame: Frame = {
    access: ruleAccess(() => {
      if (visit === undefined) {
        throw new Error("no rule is running");
      }

      return visit;
    }),
    declaration,
    seed: seed32,
    space,
    values,
    work,
  };
  const world = createWorld({
    kinds: [...declaration.kinds.values()].map((kind) => {
      const chunkSize = sparseChunkSize(kind);

      return {
        anchored: kind.anchored,
        ...(chunkSize === undefined ? {} : { chunkSize }),
        fields: generatedFields(kind, { ...ruleFrame, access: generatorAccess() }, seed32),
        name: kind.name,
      };
    }),
    seed: seed32,
    space,
    systems: declaration.rules.map((rule) => ({
      kind: rule.kind,
      mode: rule.mode,
      name: rule.name,
      period: rule.period,
      run: (mote, context) => {
        visit = { context, kind: rule.kind, mote };
        inFrame(ruleFrame, () => {
          rule.run(handleOf(declaration, rule.kind, mote.slot));
        });
      },
    })),
  });
  const { setup } = declaration;
  if (setup !== undefined) {
    const stream = createRng((seed32 ^ setup.salt) >>> 0);
    work.reset();
    inFrame({ ...ruleFrame, access: worldAccess(world, stream, true) }, setup.run);
  }
  const readFrame: Frame = { ...ruleFrame, access: worldAccess(world, undefined, false) };
  let disposed = false;
  const live = (): World => {
    if (disposed) {
      throw new Error("the world is disposed");
    }

    return world;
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
  const layers = layersOf(declaration, values);
  const agentLayers = declaration.agentLayers.map((layer) => ({ ...layer }));
  const layerData = (kind: string, field: string): LayerData => {
    const { anchored } = kindOf(declaration, kind);
    const slots = [...live().slots(kind)];
    const positions: number[] = [];
    const column = Float64Array.from(slots, (slot) => {
      if (!anchored) {
        positions.push(...world.positionOf(kind, slot));
      }

      return world.read(kind, slot, field);
    });

    return { anchored, positions: Float64Array.from(positions), slots, values: column };
  };
  const agentData = (index: number): AgentData => {
    const layer = agentLayers[index];
    if (layer === undefined) {
      throw new RangeError(`no agent layer ${String(index)} of ${String(agentLayers.length)}`);
    }
    const slots = Uint32Array.from(live().slots(layer.kind));
    const read = (field: string): number[] =>
      Array.from(slots, (slot) => world.read(layer.kind, slot, field));

    return {
      colour: Float64Array.from(layer.colour.by === "field" ? read(layer.colour.field) : []),
      heading: Float64Array.from(
        Array.from(slots, (slot) =>
          (layer.heading ?? []).map((field) => world.read(layer.kind, slot, field)),
        ).flat(),
      ),
      positions: Float64Array.from(
        Array.from(slots, (slot) => world.positionOf(layer.kind, slot)).flat(),
      ),
      size: Float64Array.from(layer.size === undefined ? [] : read(layer.size.field)),
      slots,
    };
  };
  const describeSpace = (): SpaceDescription => ({
    axisSizes: [...sizes],
    cellCount: space.cellCount,
    centres: Float64Array.from(
      indicesBelow(space.cellCount).flatMap((cell) => space.centreOf(cell)),
    ),
    dimensions: space.dimensions,
    spaceKind: space.kind(),
  });

  return {
    agentData,
    agentLayers,
    cellContaining: (point) => space.cellContaining(point),
    get id() {
      return declaration.id;
    },
    inspectSegmentCell: () => {
      throw new RangeError("segment cell inspection is only available for multi-tier models");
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
    space: describeSpace,
    step: (ticks = ONE_TICK) => {
      advance(ticks);
    },
    [Symbol.dispose]: () => {
      disposed = true;
    },
    get tick() {
      return live().tick;
    },
    tierCount: () => 1,
    tierSpace: (tier) => {
      if (tier !== 0) {
        throw new RangeError(`tier ${String(tier)} is out of range`);
      }

      return describeSpace();
    },
    values,
  };
}
