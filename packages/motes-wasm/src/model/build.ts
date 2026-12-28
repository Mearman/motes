import { createAtlas } from "../atlas.ts";
import type { TierCouplingSpec } from "../atlas.ts";
import { createRng } from "../functions.ts";
import type {
  AgentData,
  AgentLayerSpec,
  LayerData,
  LayerSpec,
  ModelWorld,
  ParameterSpec,
  ParameterValue,
  SpaceDescription,
  TierView,
  Values,
} from "../models.ts";
import { spaceHandle } from "../space.ts";
import { createWorld } from "../world.ts";
import type { FieldSpec, SystemSpec, WorldSpec } from "../world.ts";
import {
  atlasStore,
  couplingAccess,
  generatorAccess,
  ruleAccess,
  worldAccess,
  worldStore,
} from "./access.ts";
import type { TierStore, Visit } from "./access.ts";
import { asCallback } from "./callbacks.ts";
import type { ModelCallback } from "./callbacks.ts";
import { numberOf } from "./constants.ts";
import { inFrame, kindOf, withValues } from "./frame.ts";
import type {
  CouplingDeclaration,
  Declaration,
  DeclaredAgentLayer,
  DeclaredRange,
  Frame,
  KindDeclaration,
  TierDeclaration,
} from "./frame.ts";
import { handleOf } from "./motes.ts";
import { drawnTier, drawnTiers, primaryTier, projectionOf, ringOf } from "./projection.ts";
import type { ProjectionSource } from "./projection.ts";
import { tierSpacesOf } from "./spaces.ts";
import type { FieldRef, Fields } from "./types.ts";
import { Work, indicesBelow } from "./work.ts";

const ONE_TICK = 1;
const NONE = 0;
/** The most cells whose centres a description of a space holds, as the engine's description of a registered model's space. */
const MAX_EAGER_CENTRES = 65_536;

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
 * A layer's range for some values: each end evaluated.
 * @param what - What the range is of, for an error.
 * @param range - The range as declared.
 * @param values - The values of the world being built, or the defaults.
 * @returns The range.
 * @throws RangeError when an end is not a number or the low end is not below the high end.
 */
function rangeOf(what: string, range: DeclaredRange, values: Values): LayerSpec["range"] {
  if (range === "auto") {
    return "auto";
  }
  const [low, high] = range.map((bound) => {
    const value = withValues(values, () => numberOf(bound, values));
    if (typeof value !== "number") {
      throw new RangeError(`an end of the range of ${what} is not a number`);
    }

    return value;
  });
  if (low === undefined || high === undefined || !(low < high)) {
    throw new RangeError(
      `the range of ${what} has its low end ${String(low)} at or above its high end ${String(high)}`,
    );
  }

  return [low, high];
}

/**
 * The layers a declaration describes, for some values: each end of a range evaluated.
 * @param declaration - The declaration.
 * @param values - The values of the world being built, or the defaults.
 * @returns The layers as a registered model lists them.
 * @throws RangeError when an end is not a number or the low end is not below the high end.
 */
export function layersOf(declaration: Readonly<Declaration>, values: Values): LayerSpec[] {
  return declaration.layers.map((layer) => ({
    ...layer,
    range: asCallback({ label: layer.label, role: "layer" }, () =>
      rangeOf(`the ${layer.label} layer`, layer.range, values),
    ),
  }));
}

/**
 * An agent layer for some values: each end of the ranges of its colour and its size evaluated.
 * @param layer - The layer as declared.
 * @param values - The values of the world being built, or the defaults.
 * @returns The layer as a registered model lists it.
 * @throws RangeError when an end is not a number or a low end is not below its high end.
 */
function agentLayerFor(layer: DeclaredAgentLayer, values: Values): AgentLayerSpec {
  const { colour, size, ...rest } = layer;

  return asCallback({ label: layer.label, role: "layer" }, () => ({
    ...rest,
    colour:
      colour.by === "class"
        ? colour
        : {
            ...colour,
            range: rangeOf(`the colour of the ${layer.label} layer`, colour.range, values),
          },
    ...(size === undefined
      ? {}
      : {
          size: {
            ...size,
            range: rangeOf(`the size of the ${layer.label} layer`, size.range, values),
          },
        }),
  }));
}

/**
 * The agent layers a declaration describes, for some values: those declared, then one for each free kind no layer of either sort draws, named for the kind and in the first class no other agent layer has, so every mote of a world is seen.
 * @param declaration - The declaration.
 * @param values - The values of the world being built, or the defaults.
 * @returns The layers as a registered model lists them.
 * @throws RangeError when an end of a range is not a number or a low end is not below its high end.
 */
export function agentLayersOf(
  declaration: Readonly<Declaration>,
  values: Values,
): AgentLayerSpec[] {
  const declared = declaration.agentLayers.map((layer) => agentLayerFor(layer, values));
  const drawn = new Set([...declaration.layers, ...declared].map(({ kind }) => kind));
  const undrawn = [...declaration.kinds.values()].filter(
    ({ anchored, name }) => !anchored && !drawn.has(name),
  );

  const taken = new Set(
    declared.flatMap(({ colour }) => (colour.by === "class" ? [colour.class] : [])),
  );
  // As many classes as there are layers always leave one for each undrawn kind.
  const free = indicesBelow(declared.length + undrawn.length).filter((index) => !taken.has(index));

  return [
    ...declared,
    ...free.flatMap((index, order): AgentLayerSpec[] => {
      const kind = undrawn[order];

      return kind === undefined
        ? []
        : [{ colour: { by: "class", class: index }, kind: kind.name, label: kind.name }];
    }),
  ];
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

                  return asCallback({ kind: kind.name, name, role: "field" }, () =>
                    inFrame(generating, () => generator.generate(cell, space, given)),
                  );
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

/** What makes a tier's world: the tier, the frames its rules and generators run in, and where a rule records its visit. */
interface TierParts {
  readonly tier: Readonly<TierDeclaration>;
  readonly index: number;
  readonly frame: Readonly<Frame>;
  readonly generating: Readonly<Frame>;
  readonly visiting: (visit: Visit) => void;
}

/**
 * The engine's specification of a tier's world.
 * @param declaration - The declaration.
 * @param parts - The tier, its frames and where a rule records its visit.
 * @returns The specification.
 */
function tierSpec(declaration: Readonly<Declaration>, parts: Readonly<TierParts>): WorldSpec {
  const { frame, generating, index, tier, visiting } = parts;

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
    systems: tier.rules.map((rule): SystemSpec => {
      const callback: ModelCallback = { name: rule.name, role: "rule", tier: tier.name };

      return {
        kind: rule.kind,
        mode: rule.mode,
        name: rule.name,
        period: rule.period,
        ...(rule.halo === undefined ? {} : { scope: { halo: rule.halo, mode: "active" } }),
        run: (mote, context) => {
          visiting({ context, kind: rule.kind, mote });
          asCallback(callback, () => {
            inFrame(frame, () => {
              rule.run(handleOf(declaration, rule.kind, mote.slot));
            });
          });
        },
      };
    }),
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
  const tierSpaces = tierSpacesOf(declaration, values, seed32);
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
    tierSpec(declaration, {
      frame: frameOf(index),
      generating: { ...frameOf(index), access: generatorAccess() },
      index,
      tier,
      visiting: (next) => {
        visit = next;
      },
    }),
  );
  const engine = engineOf(declaration, specs, frameOf);
  for (const [index, tier] of declaration.tiers.entries()) {
    const { setup } = tier;
    if (setup !== undefined) {
      const stream = createRng((seed32 ^ setup.salt) >>> 0);
      work.reset();
      asCallback({ role: "setup", tier: tier.name }, () => {
        inFrame(
          { ...frameOf(index), access: worldAccess(declaration, engine, stream, index) },
          setup.run,
        );
      });
    }
  }
  const readFrame: Frame = {
    ...frameOf(0),
    access: worldAccess(declaration, engine, undefined, undefined),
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
  const agentLayers = agentLayersOf(declaration, values);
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
    const space = tierSpaces[tier];
    if (space === undefined) {
      throw new RangeError(`tier ${String(tier)} is out of range`);
    }

    return {
      axisSizes: [...spaceHandle(space).axisSizes()],
      cellCount: space.cellCount,
      centres: Float64Array.from(
        indicesBelow(space.cellCount > MAX_EAGER_CENTRES ? NONE : space.cellCount).flatMap((cell) =>
          space.centreOf(cell),
        ),
      ),
      dimensions: space.dimensions,
      spaceKind: space.kind(),
    };
  };
  const reading = <T>(read: () => T): T =>
    inFrame(readFrame, () => {
      live();
      work.reset();

      return read();
    });

  const source: ProjectionSource = {
    agentLayers,
    declaration,
    reading,
    spaces: tierSpaces,
    tick: () => live().tick(),
    tiers: () => live().tiers,
  };
  const views = new Map<number, TierView>();
  const viewOf = (tier: number): TierView => {
    const known = views.get(tier);
    if (known !== undefined) {
      return known;
    }
    const space = tierSpaces[tier];
    if (space === undefined) {
      throw new RangeError(`${declaration.id} has no tier ${String(tier)}`);
    }
    const ring = ringOf(declaration, tier);
    const view: TierView = {
      ...projectionOf(source, tier),
      cellContaining: (point) => space.cellContaining(point),
      centreOf: (cell) => space.centreOf(cell),
      layers: layers.filter((layer) => drawnTier(declaration, layer.kind) === tier),
      name: declaration.tiers[tier]?.name,
      get ring() {
        return ring === undefined ? undefined : viewOf(ring);
      },
      space: () => describeSpace(tier),
      strokes: () => {
        const store = live().tiers[tier];
        if (store === undefined) {
          throw new RangeError(`${declaration.id} has no tier ${String(tier)}`);
        }

        return store.strokes();
      },
    };
    views.set(tier, view);

    return view;
  };
  const primary = viewOf(primaryTier(declaration));

  return {
    agentData,
    agentLayers,
    cellContaining: primary.cellContaining,
    centreOf: primary.centreOf,
    get id() {
      return declaration.id;
    },
    inspectSegmentCell: primary.inspectSegmentCell,
    layerBytes: (kind, field) => Uint8Array.from(layerData(kind, field).values),
    layerData,
    layers,
    metrics: () =>
      reading(() =>
        Object.fromEntries(
          [...declaration.metrics].map(([name, report]) => [
            name,
            asCallback({ name, role: "metric" }, report),
          ]),
        ),
      ),
    orbitalFrame: primary.orbitalFrame,
    restore: (bytes) => {
      live().load(bytes);
    },
    run: advance,
    get seed() {
      return seed32;
    },
    segmentFrame: primary.segmentFrame,
    segmentStrokes: primary.segmentStrokes,
    serialise: () => live().serialise(),
    space: primary.space,
    step: (ticks = ONE_TICK) => {
      advance(ticks);
    },
    strokes: primary.strokes,
    [Symbol.dispose]: () => {
      disposed = true;
    },
    get tick() {
      return live().tick();
    },
    tierCount: () => declaration.tiers.length,
    tierSpace: describeSpace,
    tierView: (kind) => viewOf(drawnTier(declaration, kind)),
    tierViews: () => drawnTiers(declaration).map(viewOf),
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
  const hook = (
    coupling: Readonly<CouplingDeclaration>,
    run: (() => void) | undefined,
  ): TierCouplingSpec["syncDown"] =>
    run === undefined
      ? undefined
      : (access, tick) => {
          const frame = frameOf(coupling.child);
          frame.work.reset();
          asCallback({ name: coupling.name, role: "coupling" }, () => {
            inFrame({ ...frame, access: couplingAccess(declaration, access, tick) }, run);
          });
        };
  const couplings = declaration.couplings.map((coupling): TierCouplingSpec => {
    const [down, up] = [hook(coupling, coupling.down), hook(coupling, coupling.up)];

    return {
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
      ...(down === undefined ? {} : { syncDown: down }),
      ...(up === undefined ? {} : { syncUp: up }),
    };
  });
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
