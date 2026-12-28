import type { ParameterSpec, ParameterValue } from "../models.ts";
import { agentLayersOf, checkValue, buildWorld, layersOf } from "./build.ts";
import { checkGiven, DeclaredConstant } from "./constants.ts";
import { checkedCell, current, currentValues, kindOf, spaceOf, spendWork } from "./frame.ts";
import type {
  CouplingDeclaration,
  Declaration,
  DeclaredAgentLayer,
  DeclaredRange,
  KindDeclaration,
  ProjectionDeclaration,
  SpaceDeclaration,
  TierDeclaration,
} from "./frame.ts";
import { DEFAULT_BASELINE_TICKS } from "./functions.ts";
import { handleOf, listOf, moteOf } from "./motes.ts";
import { indicesBelow } from "./work.ts";
import type {
  FieldRef,
  Fields,
  KindMembers,
  LayerBound,
  Model,
  ModelOptions,
  MoteList,
  Parameter,
  PatchKind,
  Projection,
  SpaceSize,
  Tier,
  TierMembers,
} from "./types.ts";

/** What a field may not be named: the members of a mote and of a kind. */
const RESERVED_MEMBERS: ReadonlySet<string> = new Set([
  "all",
  "anchored",
  "at",
  "byCell",
  "cell",
  "clearDrawing",
  "count",
  "die",
  "first",
  "firstOccupant",
  "moveTo",
  "name",
  "near",
  "neighbours",
  "occupants",
  "occupantsAt",
  "penDown",
  "penUp",
  "position",
  "set",
  "setPenColour",
  "setPenWidth",
  "slot",
  "within",
]);

/** The shape of a name, and what it allows in words. */
interface NameShape {
  readonly allowed: string;
  readonly pattern: Readonly<RegExp>;
}

const IDENTIFIER: NameShape = {
  allowed: "lower case letters, digits and underscores, starting with a letter",
  pattern: /^[a-z][a-z0-9_]*$/u,
};
/** A metric's or a parameter's name, which may be camel case. */
const CAMEL_NAME: NameShape = {
  allowed: "letters, digits and underscores, starting with a lower case letter",
  pattern: /^[a-z][A-Za-z0-9_]*$/u,
};
/** A constant's name, which may be in capitals too. */
const CONSTANT_NAME: NameShape = {
  allowed: "letters, digits and underscores, starting with a letter",
  pattern: /^[A-Za-z][A-Za-z0-9_]*$/u,
};
const MODEL_ID: NameShape = {
  allowed: "lower case letters, digits, hyphens and underscores, starting with a letter",
  pattern: /^[a-z][a-z0-9_-]*$/u,
};
const FIRST_PERIOD = 1;

/**
 * Checks a name a user chooses.
 * @param what - What it names.
 * @param name - The name.
 * @param shape - What the name must match.
 * @throws RangeError when it does not match.
 */
function checkName(what: string, name: string, shape: NameShape): void {
  if (!shape.pattern.test(name)) {
    throw new RangeError(
      `${what} ${JSON.stringify(name)} is not an allowed name; use ${shape.allowed}`,
    );
  }
}

/**
 * The value chosen for a parameter in the running callback's world.
 * @param name - The parameter's name.
 * @returns The value.
 * @throws Error outside a callback; RangeError when the world has no value.
 */
function chosenValue(name: string): ParameterValue {
  const value = currentValues()[name];
  if (value === undefined) {
    throw new RangeError(`no value for the parameter ${name}`);
  }

  return value;
}

/** A parameter of a choice: its value is the chosen one of the world whose callback is running. */
class ChoiceParameter implements Parameter {
  readonly name: string;

  constructor(name: string) {
    this.name = name;
  }

  get value(): ParameterValue {
    return chosenValue(this.name);
  }
}

/** A parameter that is a number: an integer or a real. */
class NumberParameter implements Parameter<number> {
  readonly name: string;

  constructor(name: string) {
    this.name = name;
  }

  get value(): number {
    const value = chosenValue(this.name);
    if (typeof value !== "number") {
      throw new RangeError(`the parameter ${this.name} is not a number`);
    }

    return value;
  }
}

/**
 * Whether an object has a property for every field of a kind.
 * @param kind - The object.
 * @param fields - The kind's fields.
 * @returns True when it has them all.
 */
function hasRefs<F extends Fields>(
  kind: Readonly<KindMembers<F>>,
  fields: Fields,
): kind is KindMembers<F> & { readonly [K in keyof F]: FieldRef } {
  return Object.keys(fields).every((field) => field in kind);
}

/**
 * Declares a kind and makes the object a model's code names it by.
 * @param declaration - The model's declaration.
 * @param kind - The kind's name, whether it is a patch kind and its fields.
 * @returns The kind, with a `FieldRef` for each field.
 * @throws RangeError for a name or field name that is not allowed or already used.
 */
function declareKind<F extends Fields>(
  declaration: Readonly<Declaration>,
  kind: Readonly<KindDeclaration> & { readonly fields: F },
): PatchKind<F> {
  const { anchored, fields, name } = kind;
  checkName("a kind", name, IDENTIFIER);
  if (declaration.kinds.has(name)) {
    throw new RangeError(`${declaration.id} already has a kind ${name}`);
  }
  for (const field of Object.keys(fields)) {
    checkName("a field", field, IDENTIFIER);
    if (RESERVED_MEMBERS.has(field)) {
      throw new RangeError(`${field} is a member of a mote or a kind and cannot name a field`);
    }
  }
  declaration.kinds.set(name, kind);
  const allPatches = anchored ? new WeakMap<object, MoteList<F>>() : undefined;
  const anchoredAll = (): MoteList<F> => {
    const frame = current();
    const { declaration: own } = frame;
    const space = spaceOf(frame, kind);
    spendWork(space.cellCount);
    let cached = allPatches?.get(space);
    if (cached === undefined) {
      cached = listOf(
        indicesBelow(space.cellCount).map((slot) => moteOf<F>(handleOf(own, name, slot), fields)),
      );
      allPatches?.set(space, cached);
    }

    return cached;
  };
  const members: KindMembers<F> = {
    all: () => {
      if (anchored) {
        return anchoredAll();
      }
      const { access, declaration: own } = current();
      const slots = access.slots(name);
      spendWork(slots.length);

      return listOf(slots.map((slot) => moteOf<F>(handleOf(own, name, slot), fields)));
    },
    anchored,
    byCell: () => {
      if (anchored) {
        return anchoredAll();
      }
      const frame = current();
      const { access, declaration: own } = frame;
      const space = spaceOf(frame, kind);
      spendWork(space.cellCount);
      const slots = indicesBelow(space.cellCount).flatMap((cell) => access.occupants(name, cell));

      return listOf(slots.map((slot) => moteOf<F>(handleOf(own, name, slot), fields)));
    },
    at: (slot) => moteOf<F>(handleOf(declaration, name, slot), fields),
    name,
    occupantsAt: (cell) => {
      const frame = current();
      const { access, declaration: own } = frame;
      const here = checkedCell(cell, spaceOf(frame, kind));
      const slots = anchored ? [here] : access.occupants(name, here);
      spendWork(slots.length);

      return listOf(slots.map((slot) => moteOf<F>(handleOf(own, name, slot), fields)));
    },
  };
  const refs = Object.fromEntries(
    Object.keys(fields).map((field): [string, FieldRef] => [field, { field, kind: name }]),
  );
  const declared = { ...members, ...refs };
  if (!hasRefs(declared, fields)) {
    throw new Error("a kind lacks a reference to a field");
  }

  return declared;
}

/**
 * Checks that neither a parameter nor a constant has a name, since a model reads both by theirs.
 * @param declaration - The model's declaration.
 * @param name - The name.
 * @throws RangeError when one has.
 */
function checkUnused(declaration: Readonly<Declaration>, name: string): void {
  for (const [what, names] of [
    ["parameter", declaration.parameters],
    ["constant", declaration.constants],
  ] as const) {
    if (names.has(name)) {
      throw new RangeError(`${declaration.id} already has a ${what} ${name}`);
    }
  }
}

/**
 * Records a parameter's declaration.
 * @param declaration - The model's declaration.
 * @param name - The parameter's name.
 * @param spec - What it allows.
 * @param initial - The default.
 * @throws RangeError for a name already used or a default the parameter does not allow.
 */
function declareParameter(
  declaration: Readonly<Declaration>,
  name: string,
  spec: Readonly<ParameterSpec>,
  initial: ParameterValue,
): void {
  checkName("a parameter", name, CAMEL_NAME);
  checkUnused(declaration, name);
  checkValue(declaration.id, name, spec, initial);
  declaration.parameters.set(name, spec);
  declaration.defaults.set(name, initial);
}

/**
 * A layer's range: both ends, or neither for a range fitted to what is shown.
 * @param bounds - The low and high ends, or `undefined`.
 * @returns The range, its ends not yet evaluated.
 * @throws RangeError when an end can be no number.
 */
function rangeOf(bounds: readonly [LayerBound, LayerBound] | undefined): DeclaredRange {
  if (bounds === undefined) {
    return "auto";
  }
  const [low, high] = bounds;
  checkGiven("the low end of a range", low);
  checkGiven("the high end of a range", high);

  return [low, high];
}

/**
 * Every count and length a space is declared with.
 * @param space - The space.
 * @returns What was given for each, not yet evaluated.
 */
function sizesOf(space: Readonly<SpaceDeclaration>): readonly SpaceSize[] {
  switch (space.shape) {
    case "continuous":
      return [space.dimensions, space.extent, space.bin];
    case "hex":
      return [space.columns, space.rows];
    case "lattice":
      return space.sizes;
    case "ringSystem":
      return [];
    case "smallWorld":
      return [space.nodes, space.reach, space.rewiring];
    case "sphere":
      return [space.frequency];
    case "topopolis":
      return [space.segments, space.axial, space.circumferential, space.shells];
    default:
      throw new Error(`Unknown space ${JSON.stringify(space satisfies never)}`);
  }
}

/**
 * Checks that a kind has a field.
 * @param kind - The kind.
 * @param field - The field's name.
 * @throws RangeError when it has not.
 */
function checkField(kind: Readonly<KindDeclaration>, field: string): void {
  if (!(field in kind.fields)) {
    throw new RangeError(`${kind.name} has no field ${field}`);
  }
}

/**
 * Builds the agent layer an `agentLayer` call describes.
 * @param declared - The kind drawn.
 * @param label - The layer's name.
 * @param options - Colour, size and heading.
 * @returns The layer.
 * @throws RangeError unless exactly one of `class` and `colourBy` is given, or for a field the kind lacks.
 */
function agentLayerOf(
  declared: Readonly<KindDeclaration>,
  label: string,
  options: Readonly<Parameters<Model["agentLayer"]>[2]>,
): DeclaredAgentLayer {
  if (declared.anchored) {
    throw new RangeError(`${declared.name} is a patch kind: draw it with layer`);
  }
  const { colourBy, heading, sizeBy } = options;
  if ((options.class === undefined) === (colourBy === undefined)) {
    throw new RangeError("an agent layer needs exactly one of class and colourBy");
  }
  for (const field of [colourBy, sizeBy, ...(heading ?? [])]) {
    if (field !== undefined) {
      checkField(declared, field);
    }
  }
  const colour: DeclaredAgentLayer["colour"] =
    colourBy === undefined
      ? { by: "class", class: options.class ?? 0 }
      : {
          by: "field",
          field: colourBy,
          palette: options.palette ?? "sequential",
          range: rangeOf(options.colourRange),
        };

  return {
    colour,
    ...(heading === undefined ? {} : { heading: [...heading] }),
    kind: declared.name,
    label,
    ...(sizeBy === undefined ? {} : { size: { field: sizeBy, range: rangeOf(options.sizeRange) } }),
  };
}

/**
 * The declaring members of one tier: its space, kinds, setup and rules.
 * @param declaration - The model's declaration.
 * @param tier - The tier's index.
 * @param usable - Checks, before each declaration, that the tier may still be declared to.
 * @returns The members.
 */
function tierMembers(
  declaration: Readonly<Declaration>,
  tier: number,
  usable: () => void,
): TierMembers {
  const own = (): TierDeclaration => {
    usable();
    const found = declaration.tiers[tier];
    if (found === undefined) {
      throw new RangeError(`${declaration.id} has no tier ${String(tier)}`);
    }

    return found;
  };
  const declareSpace = (space: SpaceDeclaration): void => {
    const found = own();
    if (found.space !== undefined) {
      throw new Error(`${found.name ?? declaration.id} already has a space`);
    }
    for (const size of sizesOf(space)) {
      checkGiven("a size of the space", size);
    }
    found.space = space;
  };

  return {
    agents: (name, fields) => {
      own();

      return declareKind(declaration, { anchored: false, fields, name, tier });
    },
    bounded: (sizes, neighbourhood = "moore") => {
      declareSpace({ neighbourhood, shape: "lattice", sizes, wrap: false });
    },
    continuous: (dimensions, extent, bin, wrapped = true) => {
      declareSpace({ bin, dimensions, extent, shape: "continuous", wrap: wrapped });
    },
    hex: (columns, rows, wrapped = true) => {
      declareSpace({ columns, rows, shape: "hex", wrap: wrapped });
    },
    patches: (name, fields) => {
      own();

      return declareKind(declaration, { anchored: true, fields, name, tier });
    },
    ringSystem: ({ bodies, ring, sectors, spin, star }) => {
      const index = declaration.tiers.findIndex((found) => found.name === ring.name);
      if (index < 0) {
        throw new RangeError(`${declaration.id} has no tier ${ring.name}`);
      }
      declareSpace({
        bodies: bodies.map((body) => ({ ...body })),
        ring: index,
        sectors,
        shape: "ringSystem",
        spin,
        star,
      });
    },
    rule: (name, kind, schedule, run) => {
      const found = own();
      const declared = kindOf(declaration, kind.name);
      if (declared.tier !== tier) {
        throw new RangeError(`${kind.name} is not a kind of ${found.name ?? declaration.id}`);
      }
      const {
        halo,
        mode,
        period = FIRST_PERIOD,
      } = typeof schedule === "string" ? { halo: undefined, mode: schedule } : schedule;
      found.rules.push({
        kind: kind.name,
        mode,
        name,
        period,
        ...(halo === undefined ? {} : { halo }),
        run: (handle) => {
          run(moteOf(handle, declared.fields));
        },
      });
    },
    setup: (salt, run) => {
      const found = own();
      if (found.setup !== undefined) {
        throw new Error(`${found.name ?? declaration.id} already has a setup`);
      }
      found.setup = { run, salt };
    },
    smallWorld: (nodes, reach, rewiring, salt) => {
      declareSpace({ nodes, reach, rewiring, salt, shape: "smallWorld" });
    },
    space: (wrapped, sizes, neighbourhood = "moore") => {
      declareSpace({ neighbourhood, shape: "lattice", sizes, wrap: wrapped });
    },
    sphere: (frequency) => {
      declareSpace({ frequency, shape: "sphere" });
    },
    topopolis: (segments, axial, circumferential, shells) => {
      declareSpace({ axial, circumferential, segments, shape: "topopolis", shells });
    },
    torus: (sizes, neighbourhood = "moore") => {
      declareSpace({ neighbourhood, shape: "lattice", sizes, wrap: true });
    },
  };
}

/**
 * Whether a tier has had anything declared to it.
 * @param declaration - The model's declaration.
 * @param tier - The tier.
 * @returns True when it has a space, a setup, a rule or a kind.
 */
function declaredTo(declaration: Readonly<Declaration>, tier: Readonly<TierDeclaration>): boolean {
  const index = declaration.tiers.indexOf(tier);

  return (
    tier.space !== undefined ||
    tier.setup !== undefined ||
    tier.rules.length > 0 ||
    [...declaration.kinds.values()].some((kind) => kind.tier === index)
  );
}

/**
 * The index of a tier a coupling names.
 * @param declaration - The model's declaration.
 * @param tier - The tier.
 * @returns Its index.
 * @throws RangeError for a tier of another model.
 */
function tierIndex(declaration: Readonly<Declaration>, tier: Readonly<Tier>): number {
  const index = declaration.tiers.findIndex((found) => found.name === tier.name);
  if (index < 0) {
    throw new RangeError(`${declaration.id} has no tier ${tier.name}`);
  }

  return index;
}

/**
 * Checks what a projection names and records it.
 * @param declaration - The model's declaration.
 * @param view - The projection.
 * @returns It as declared.
 * @throws RangeError for a tier, a kind or a parameter of another model, a tier that is not a topopolis, a window without `segment` or the other way round, or a field that is not of a patch kind of the tier it is read from.
 */
function projectionDeclared(
  declaration: Readonly<Declaration>,
  view: Readonly<Projection>,
): ProjectionDeclaration {
  const { alert, climate, day, elsewhere = [], focus, population, segment, temperature } = view;
  const topopolis = (what: string, tier: Readonly<Tier>): number => {
    const index = tierIndex(declaration, tier);
    if (declaration.tiers[index]?.space?.shape !== "topopolis") {
      throw new RangeError(`the ${what} of a projection is a topopolis, not ${tier.name}`);
    }

    return index;
  };
  const patchOf = (what: string, field: Readonly<FieldRef>, tier: number | undefined): void => {
    const kind = kindOf(declaration, field.kind);
    checkField(kind, field.field);
    if (!kind.anchored || kind.tier !== tier) {
      throw new RangeError(`${field.kind}.${field.field} is not a field of a patch of ${what}`);
    }
  };
  const ring = topopolis("ring", view.ring);
  if ((view.window === undefined) !== (segment === undefined)) {
    throw new RangeError("a projection has a window and the segments it is of, or neither");
  }
  if (segment === undefined && (elsewhere.length > 0 || focus !== undefined)) {
    throw new RangeError("a projection without a window has no focus and nothing elsewhere");
  }
  const window =
    view.window === undefined || segment === undefined
      ? undefined
      : { elsewhere: [...elsewhere], segment, tier: topopolis("window", view.window) };
  if (focus !== undefined && declaration.parameters.get(focus.name)?.kind !== "integer") {
    throw new RangeError(`${declaration.id} has no whole-number parameter ${focus.name}`);
  }
  const system = declaration.tiers.findIndex(
    ({ space }) => space?.shape === "ringSystem" && space.ring === ring,
  );
  for (const field of [temperature, alert, population]) {
    if (field !== undefined) {
      patchOf("the star system around the ring", field, system);
    }
  }
  elsewhere.forEach(([field], index) => {
    patchOf("the window", field, window?.tier);
    if (
      elsewhere.findIndex(([other]) => other.kind === field.kind && other.field === field.field) !==
      index
    ) {
      throw new RangeError(`${field.kind}.${field.field} is given twice`);
    }
  });

  return {
    climate,
    day,
    focus: focus?.name,
    readings: { alert, population, temperature },
    ring,
    template: view.template,
    window,
  };
}

/**
 * A coupling a hook is declared for.
 * @param declaration - The model's declaration.
 * @param name - The coupling's name.
 * @param hook - The hook being declared.
 * @returns The coupling.
 * @throws Error for a coupling not declared, or one that already has the hook.
 */
function couplingNamed(
  declaration: Readonly<Declaration>,
  name: string,
  hook: "down" | "up",
): CouplingDeclaration {
  const coupling = declaration.couplings.find((found) => found.name === name);
  if (coupling === undefined) {
    throw new Error(`${declaration.id} has no coupling ${name}`);
  }
  if (coupling[hook] !== undefined) {
    throw new Error(`the coupling ${name} already has its ${hook} hook`);
  }

  return coupling;
}

/**
 * Declares a model.
 * @param id - Lower-case words joined by hyphens or underscores, used in links.
 * @param options - Title, summary, category and baseline length.
 * @returns The model, to which parameters, a space, kinds, a setup, rules, metrics and layers are declared, or tiers with couplings between them.
 * @throws RangeError for an id that is not a name.
 */
export function model(id: string, options: Readonly<ModelOptions> = {}): Model {
  checkName("the model id", id, MODEL_ID);
  const declaration: Declaration = {
    agentLayers: [],
    constants: new Set(),
    couplings: [],
    projection: undefined,
    defaults: new Map(),
    handles: new Map(),
    id,
    kinds: new Map(),
    layers: [],
    metrics: new Map(),
    options,
    parameters: new Map(),
    tiers: [{ name: undefined, rules: [], setup: undefined, space: undefined }],
  };
  const numberParameter = (name: string, spec: Readonly<ParameterSpec>, initial: number) => {
    declareParameter(declaration, name, spec, initial);

    return new NumberParameter(name);
  };
  const single = tierMembers(declaration, 0, () => {
    if (declaration.tiers[0]?.name !== undefined) {
      throw new Error(`${id} has tiers: declare to one of them`);
    }
  });

  return {
    ...single,
    agentLayer: (kind, label, layerOptions) => {
      declaration.agentLayers.push(
        agentLayerOf(kindOf(declaration, kind.name), label, layerOptions),
      );
    },
    build: (seed, values = {}) => buildWorld(declaration, seed, values),
    choice: (name, choiceOptions) => {
      declareParameter(
        declaration,
        name,
        { choices: [...choiceOptions.choices], kind: "choice" },
        choiceOptions.initial,
      );

      return new ChoiceParameter(name);
    },
    constant: (name, value) => {
      checkName("a constant", name, CONSTANT_NAME);
      checkUnused(declaration, name);
      checkGiven(`the value of the constant ${name}`, value);
      declaration.constants.add(name);

      return new DeclaredConstant(name, value);
    },
    coupling: (name, { child, ledgers, parent, period }) => {
      checkName("a coupling", name, MODEL_ID);
      if (declaration.couplings.some((found) => found.name === name)) {
        throw new RangeError(`${id} already has a coupling ${name}`);
      }
      const [from, to] = [tierIndex(declaration, parent), tierIndex(declaration, child)];
      if (from === to) {
        throw new RangeError(`the coupling ${name} joins a tier to itself`);
      }
      for (const [high, low] of ledgers) {
        if (
          kindOf(declaration, high.kind).tier !== from ||
          kindOf(declaration, low.kind).tier !== to
        ) {
          throw new RangeError(
            `a ledger of ${name} joins ${high.kind}.${high.field} of the parent to ${low.kind}.${low.field} of the child`,
          );
        }
      }
      declaration.couplings.push({
        child: to,
        down: undefined,
        ledgers: [...ledgers],
        name,
        parent: from,
        period,
        up: undefined,
      });
    },
    definition: () => ({
      agentLayers: agentLayersOf(declaration, Object.fromEntries(declaration.defaults)),
      baselineTicks: options.baselineTicks ?? DEFAULT_BASELINE_TICKS,
      category: options.category ?? "showcase",
      defaults: Object.fromEntries(declaration.defaults),
      id,
      layers: layersOf(declaration, Object.fromEntries(declaration.defaults)),
      ...(declaration.tiers.length > 1 ? { multiTier: true } : {}),
      parameters: Object.fromEntries(declaration.parameters),
      summary: options.summary ?? "",
      title: options.title ?? id,
    }),
    down: (name, run) => {
      couplingNamed(declaration, name, "down").down = run;
    },
    id,
    integer: (name, integerOptions) =>
      numberParameter(
        name,
        {
          kind: "integer",
          max: integerOptions.max,
          min: integerOptions.min,
          ...(integerOptions.unit === undefined ? {} : { unit: integerOptions.unit }),
        },
        integerOptions.initial,
      ),
    layer: (field, label, palette, bounds) => {
      declaration.layers.push({
        field: field.field,
        kind: field.kind,
        label,
        palette,
        range: rangeOf(bounds),
      });
    },
    projection: (view) => {
      if (declaration.projection !== undefined) {
        throw new Error(`${id} already has a projection`);
      }
      declaration.projection = projectionDeclared(declaration, view);
    },
    metric: (name, run) => {
      checkName("a metric", name, CAMEL_NAME);
      if (declaration.metrics.has(name)) {
        throw new RangeError(`${id} already has a metric ${name}`);
      }
      declaration.metrics.set(name, run);
    },
    real: (name, realOptions) =>
      numberParameter(
        name,
        {
          kind: "real",
          max: realOptions.max,
          min: realOptions.min,
          ...(realOptions.scale === undefined ? {} : { scale: realOptions.scale }),
          ...(realOptions.unit === undefined ? {} : { unit: realOptions.unit }),
        },
        realOptions.initial,
      ),
    up: (name, run) => {
      couplingNamed(declaration, name, "up").up = run;
    },
    tier: (name) => {
      checkName("a tier", name, IDENTIFIER);
      const [first] = declaration.tiers;
      if (first === undefined) {
        throw new Error(`${id} has no tiers`);
      }
      if (declaration.tiers.some((found) => found.name === name)) {
        throw new RangeError(`${id} already has a tier ${name}`);
      }
      if (first.name === undefined && declaredTo(declaration, first)) {
        throw new Error(`${id} is declared as one world: declare every tier with tier`);
      }
      let index = declaration.tiers.length;
      if (first.name === undefined) {
        declaration.tiers[0] = { ...first, name };
        index = 0;
      } else {
        declaration.tiers.push({ name, rules: [], setup: undefined, space: undefined });
      }

      return { ...tierMembers(declaration, index, () => undefined), name };
    },
  };
}
