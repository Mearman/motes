/**
 * The model API: a declarative layer over `createWorld` that gives a world what a registered model has (parameters with ranges and defaults, layers, agent layers and metrics) and builds a world the renderers can draw.
 *
 * A model is declared once with `model`; `build(seed, values)` makes a world from the declaration, as often as wanted. The functions a rule calls (`chance`, `spawn`, `total`...) act on the world whose callback is running, so a rule or a metric is written without naming a world. All numbers are doubles and every random draw comes from the engine's stream, so a model written here gives the same bits as one written against `createWorld`.
 */
import { createRng, exactPowerOfTwo } from "./functions.ts";
import type { Rng } from "./functions.ts";
import { cellsWithin, createCubicLattice } from "./space.ts";
import type { Neighbourhood, Space } from "./space.ts";
import { createWorld } from "./world.ts";
import type { Context, FieldSpec, Mote as EngineMote, SpawnInit, World } from "./world.ts";
import type {
  AgentData,
  AgentLayerSpec,
  LayerData,
  LayerSpec,
  Metrics,
  ModelCategory,
  ModelDefinition,
  ModelWorld,
  PaletteName,
  ParameterSpec,
  ParameterValue,
  SpaceDescription,
  Values,
} from "./models.ts";

export { cos, hypot, pow, sin } from "./functions.ts";

/** How a rule visits the motes of its kind. */
export type RuleMode = "sequential" | "synchronous";

/** The fields of a kind by name, each declared with `u8`, `i32`, `f64` or `conserved`. */
export type Fields = Readonly<Record<string, FieldSpec>>;

/** A field of a kind: what a layer, a sum or a transfer names. */
export interface FieldRef {
  /** The kind's name. */
  readonly kind: string;
  /** The field's name. */
  readonly field: string;
}

/** A parameter of a model: a slider declared once. Its value is the chosen one of the world whose callback is running. */
export interface Parameter<V extends ParameterValue = ParameterValue> {
  /** The parameter's name. */
  readonly name: string;
  /**
   * The value chosen for the world whose rule, setup or metric is running.
   * @throws Error outside such a callback.
   */
  readonly value: V;
}

/** A parameter given where a number is wanted when a world is built. */
export type NumberOrParameter = number | Parameter<number>;

/** A mote seen from a rule, the setup or a metric: its fields as properties, and the members below. */
export interface MoteMembers {
  /** The mote's slot in its kind's storage: the cell for a patch. */
  readonly slot: number;
  /** The mote's position: the centre of its cell for a patch. Of another free mote only in the setup and in metrics. */
  readonly position: readonly number[];
  /** The patch under a free mote, or the patch itself. A model with more than one patch kind says which with `PatchKind.at`. */
  readonly cell: Mote<Fields>;
  /**
   * The patches next to a patch, in the engine's order.
   * @returns The neighbouring patches.
   */
  neighbours: () => MoteList<Fields>;
  /**
   * The patches within some steps of a patch, itself first.
   * @param radius - A non-negative integer.
   * @returns The patches.
   */
  within: (radius: number) => MoteList<Fields>;
  /**
   * The living free motes of a kind on a patch, in slot order.
   * @param kind - A free kind.
   * @returns The motes.
   */
  occupants: <F extends Fields>(kind: AgentKind<F>) => MoteList<F>;
  /**
   * The number of living free motes of a kind on a patch.
   * @param kind - A free kind.
   * @returns The count.
   */
  count: (kind: AgentKind<Fields>) => number;
  /**
   * The first living free mote of a kind on a patch.
   * @param kind - A free kind.
   * @returns The mote, or `undefined` when there is none.
   */
  first: <F extends Fields>(kind: AgentKind<F>) => Mote<F> | undefined;
  /** Removes the mote. A rule may remove another mote only when it is sequential. */
  die: () => void;
  /**
   * Moves the visited free mote.
   * @param target - A patch, or one coordinate per dimension.
   */
  moveTo: (target: Mote<Fields> | readonly number[]) => void;
}

/** A mote of a kind: its fields (writable) and `MoteMembers`. */
export type Mote<F extends Fields> = MoteMembers & { -readonly [K in keyof F]: number };

/** Motes in an order, with the reporters of the dialect. */
export interface MoteList<F extends Fields> extends Iterable<Mote<F>> {
  /** How many motes. */
  readonly length: number;
  /**
   * The mote at an index.
   * @param index - A whole number from 0.
   * @returns The mote, or `undefined` past the end.
   */
  at: (index: number) => Mote<F> | undefined;
  /**
   * The sum of a field over the motes, added in list order.
   * @param field - A field of the list's kind.
   * @returns The sum.
   */
  sum: (field: FieldRef) => number;
  /**
   * How many motes have a field equal to a value.
   * @param field - A field of the list's kind.
   * @param value - The value.
   * @returns The count.
   */
  countWhere: (field: FieldRef, value: number) => number;
  /**
   * The motes with the greatest value of a field, in list order. A random pick among ties is a separate, visible draw.
   * @param field - A field of the list's kind.
   * @returns The motes with the greatest value; empty for an empty list.
   */
  best: (field: FieldRef) => MoteList<F>;
}

/** What every kind offers besides its fields, which are `FieldRef`s. */
export interface KindMembers<F extends Fields> {
  /** The kind's name. */
  readonly name: string;
  /** Whether the kind is a patch: one mote per cell. */
  readonly anchored: boolean;
  /**
   * The living motes of the kind in slot order: every cell for a patch. Of a free kind, only in the setup and in metrics.
   * @returns The motes.
   */
  all: () => MoteList<F>;
  /**
   * The mote in a slot.
   * @param slot - A slot of the kind.
   * @returns The mote.
   */
  at: (slot: number) => Mote<F>;
}

/** A kind with one mote per cell. */
export type PatchKind<F extends Fields> = KindMembers<F> & { readonly [K in keyof F]: FieldRef };

/** A kind of motes that move through the space. */
export type AgentKind<F extends Fields> = KindMembers<F> & { readonly [K in keyof F]: FieldRef };

/** Options of `Model.agentLayer`: how the marks are coloured (one of `class` or `colourBy`), sized and pointed. */
export interface AgentLayerOptions {
  /** Every mark in one class of the categorical palette, counted from 0. */
  readonly class?: number;
  /** The field colouring each mark through `palette`. */
  readonly colourBy?: string;
  /** The palette of `colourBy`; sequential when absent. */
  readonly palette?: PaletteName;
  /** The range of `colourBy`; fitted to what is shown when absent. */
  readonly colourRange?: readonly [number, number];
  /** The field sizing each mark, its low end smallest. */
  readonly sizeBy?: string;
  /** The range of `sizeBy`; fitted to what is shown when absent. */
  readonly sizeRange?: readonly [number, number];
  /** The fields holding each mote's heading, one per coordinate of the space. */
  readonly heading?: readonly string[];
}

/** What a model says about itself besides its parameters and layers. */
export interface ModelOptions {
  /** The title shown in an interface; the id when absent. */
  readonly title?: string;
  /** What the model shows; empty when absent. */
  readonly summary?: string;
  /** The family it belongs to; `showcase` when absent. */
  readonly category?: ModelCategory;
  /** The ticks a stored baseline runs; `DEFAULT_BASELINE_TICKS` when absent. */
  readonly baselineTicks?: number;
}

/** The ticks of a model's baseline when it does not say. */
export const DEFAULT_BASELINE_TICKS = 100;

/** The options of a real parameter. */
export interface RealOptions {
  /** How a slider spans the range. */
  readonly scale?: "linear" | "log";
  /** What the value is measured in. */
  readonly unit?: string;
}

/** The members of a model. */
export interface Model {
  /** The model's id. */
  readonly id: string;
  /**
   * Declares an integer parameter.
   * @param name - A lower-case name with underscores.
   * @param initial - The default.
   * @param min - The least value.
   * @param max - The greatest value.
   * @param unit - What the value is measured in.
   * @returns The parameter.
   * @throws RangeError for a default outside the range or a name already used.
   */
  integer: (
    name: string,
    initial: number,
    min: number,
    max: number,
    unit?: string,
  ) => Parameter<number>;
  /**
   * Declares a real parameter.
   * @param name - A lower-case name with underscores.
   * @param initial - The default.
   * @param min - The least value.
   * @param max - The greatest value.
   * @param options - A logarithmic scale or a unit.
   * @returns The parameter.
   * @throws RangeError for a default outside the range, a logarithmic range that is not positive or a name already used.
   */
  real: (
    name: string,
    initial: number,
    min: number,
    max: number,
    options?: RealOptions,
  ) => Parameter<number>;
  /**
   * Declares a parameter that is one of a list.
   * @param name - A lower-case name with underscores.
   * @param initial - The default, one of the choices.
   * @param choices - The choices, numbers or texts.
   * @returns The parameter.
   * @throws RangeError for a default that is not a choice or a name already used.
   */
  choice: (name: string, initial: ParameterValue, choices: readonly ParameterValue[]) => Parameter;
  /**
   * Declares the space: a cubic lattice whose axes all wrap.
   * @param sizes - The cells along each axis, numbers or parameters.
   * @param neighbourhood - Which cells are neighbours, or a choice parameter giving it.
   */
  torus: (sizes: readonly NumberOrParameter[], neighbourhood?: Neighbourhood | Parameter) => void;
  /**
   * Declares the space: a cubic lattice with open edges.
   * @param sizes - The cells along each axis, numbers or parameters.
   * @param neighbourhood - Which cells are neighbours, or a choice parameter giving it.
   */
  bounded: (sizes: readonly NumberOrParameter[], neighbourhood?: Neighbourhood | Parameter) => void;
  /**
   * Declares a kind with one mote per cell.
   * @param name - A lower-case name with underscores.
   * @param fields - Its fields, in the order they are stored.
   * @returns The kind.
   */
  patches: <F extends Fields>(name: string, fields: F) => PatchKind<F>;
  /**
   * Declares a kind of motes that move through the space.
   * @param name - A lower-case name with underscores.
   * @param fields - Its fields, in the order they are stored.
   * @returns The kind.
   */
  agents: <F extends Fields>(name: string, fields: F) => AgentKind<F>;
  /**
   * Declares what happens once when a world is built. Its random draws come from the stream seeded `seed ^ salt`, never the world's own.
   * @param salt - Separates the setup's stream from the world's.
   * @param run - The setup.
   * @throws Error when the model already has a setup.
   */
  setup: (salt: number, run: () => void) => void;
  /**
   * Declares a rule applied to every mote of a kind each tick.
   * @param name - The rule's name.
   * @param kind - The kind whose motes it visits.
   * @param mode - Whether each mote sees the writes before it or the state from the start.
   * @param run - The rule, applied to one mote.
   * @param period - The rule runs on ticks that are a multiple of this; 1 when absent.
   */
  rule: <F extends Fields>(
    name: string,
    kind: PatchKind<F> | AgentKind<F>,
    mode: RuleMode,
    run: (me: Mote<F>) => void,
    period?: number,
  ) => void;
  /**
   * Declares a named number summarising the state. It may use `count`, `total`, `tick`, a list's reporters and arithmetic.
   * @param name - The metric's name.
   * @param run - The reporter.
   */
  metric: (name: string, run: () => number) => void;
  /**
   * Declares a drawable layer of a field of patches.
   * @param field - The field.
   * @param label - Its name in an interface.
   * @param palette - How values become colours.
   * @param min - The low end of the range; with `max`, absent to fit the range to what is shown.
   * @param max - The high end of the range.
   * @throws RangeError when only one end of the range is given.
   */
  layer: (field: FieldRef, label: string, palette: PaletteName, min?: number, max?: number) => void;
  /**
   * Declares a drawable layer of free motes.
   * @param kind - The free kind drawn.
   * @param label - Its name in an interface.
   * @param options - Colour, size and heading.
   * @throws RangeError unless exactly one of `class` and `colourBy` is given, or for a field the kind lacks.
   */
  agentLayer: (kind: AgentKind<Fields>, label: string, options: AgentLayerOptions) => void;
  /**
   * The model as plain data, as a registered model carries it.
   * @returns The definition.
   */
  definition: () => ModelDefinition;
  /**
   * Builds the model's world at tick 0.
   * @param seed - The seed, converted to 32 bits as `seed >>> 0`.
   * @param values - Values over the defaults.
   * @returns The world.
   * @throws RangeError for a value outside its parameter's range or a name that is no parameter, or a declaration that does not build.
   */
  build: (seed: number, values?: Values) => ModelWorld;
}

// ---------------------------------------------------------------------------------------------
// Field declarations
// ---------------------------------------------------------------------------------------------

/**
 * Declares an unsigned byte field.
 * @param initial - The value a new mote starts with.
 * @returns The field.
 */
export function u8(initial = 0): FieldSpec {
  return { initial, type: "u8" };
}

/**
 * Declares a 32-bit signed integer field.
 * @param initial - The value a new mote starts with.
 * @returns The field.
 */
export function i32(initial = 0): FieldSpec {
  return { initial, type: "i32" };
}

/**
 * Declares a 64-bit float field.
 * @param initial - The value a new mote starts with.
 * @returns The field.
 */
export function f64(initial = 0): FieldSpec {
  return { initial, type: "f64" };
}

/**
 * Declares a conserved field: only `transfer` moves amounts of it, each a multiple of a power of two.
 * @param initial - The value a new mote starts with.
 * @param exponent - The quantum is two to this power.
 * @returns The field.
 */
export function conserved(initial: number, exponent: number): FieldSpec {
  return { initial, quantum: exactPowerOfTwo(exponent), type: "f64" };
}

// ---------------------------------------------------------------------------------------------
// Declarations
// ---------------------------------------------------------------------------------------------

/** A kind as declared. */
interface KindDeclaration {
  readonly name: string;
  readonly anchored: boolean;
  readonly fields: Fields;
}

/** A rule as declared. */
interface RuleDeclaration {
  readonly name: string;
  readonly kind: string;
  readonly mode: RuleMode;
  readonly period: number;
  readonly run: (me: MoteHandle) => void;
}

/** The space as declared: its sizes and neighbourhood may be parameters, resolved when a world is built. */
interface SpaceDeclaration {
  readonly wrap: boolean;
  readonly sizes: readonly NumberOrParameter[];
  readonly neighbourhood: Neighbourhood | Parameter;
}

/** Everything `build` needs, collected by the declaring members. */
interface Declaration {
  readonly id: string;
  readonly options: ModelOptions;
  readonly parameters: Map<string, ParameterSpec>;
  readonly defaults: Map<string, ParameterValue>;
  readonly kinds: Map<string, KindDeclaration>;
  readonly rules: RuleDeclaration[];
  readonly metrics: Map<string, () => number>;
  readonly layers: LayerSpec[];
  readonly agentLayers: AgentLayerSpec[];
  /** The handle class of each kind, made on first use. */
  readonly handles: Map<string, HandleClass>;
  space: SpaceDeclaration | undefined;
  setup: { readonly salt: number; readonly run: () => void } | undefined;
}

/** What a field may not be named: the members of a mote and of a kind. */
const RESERVED_MEMBERS: ReadonlySet<string> = new Set([
  "all",
  "anchored",
  "at",
  "cell",
  "count",
  "die",
  "first",
  "moveTo",
  "name",
  "neighbours",
  "occupants",
  "position",
  "slot",
  "within",
]);

const IDENTIFIER = /^[a-z][a-z0-9_]*$/u;
const METRIC_NAME = /^[a-z][A-Za-z0-9_]*$/u;
const MODEL_ID = /^[a-z][a-z0-9_-]*$/u;

/**
 * Checks a name a user chooses.
 * @param what - What it names.
 * @param name - The name.
 * @param pattern - What the name must match.
 * @throws RangeError when it does not match.
 */
function checkName(what: string, name: string, pattern: RegExp): void {
  if (!pattern.test(name)) {
    throw new RangeError(`${what} ${JSON.stringify(name)} is not an allowed name`);
  }
}

/**
 * Finds a kind of a declaration.
 * @param declaration - The declaration.
 * @param name - The kind's name.
 * @returns The kind.
 * @throws RangeError for an unknown kind.
 */
function kindOf(declaration: Declaration, name: string): KindDeclaration {
  const kind = declaration.kinds.get(name);
  if (kind === undefined) {
    throw new RangeError(`${declaration.id} has no kind ${name}`);
  }

  return kind;
}

// ---------------------------------------------------------------------------------------------
// What a callback runs in
// ---------------------------------------------------------------------------------------------

/** What a callback may do to the world it runs in; each member refuses what its callback may not do. */
interface Access {
  readonly tick: () => number;
  readonly rng: () => Rng;
  readonly read: (kind: string, slot: number, field: string) => number;
  readonly write: (kind: string, slot: number, field: string, value: number) => void;
  readonly occupants: (kind: string, cell: number) => readonly number[];
  readonly position: (kind: string, slot: number) => readonly number[];
  readonly spawn: (kind: string, init: SpawnInit) => void;
  readonly kill: (kind: string, slot: number) => void;
  readonly moveTo: (kind: string, slot: number, point: readonly number[]) => void;
  readonly transfer: (
    kind: string,
    field: string,
    from: number,
    to: number,
    amount: number,
  ) => void;
  readonly slots: (kind: string) => readonly number[];
  readonly count: (kind: string) => number;
  readonly total: (kind: string, field: string) => number;
}

/** A running callback's surroundings: the declaration, the values and space of its world, and what it may do. */
interface Frame {
  readonly declaration: Declaration;
  readonly values: Values;
  readonly space: Space;
  readonly access: Access;
}

let active: Frame | undefined;

/**
 * Runs a callback with a frame as the one the model functions act on, and restores the previous one after.
 * @param frame - The frame.
 * @param run - The callback.
 * @returns What the callback returns.
 */
function inFrame<T>(frame: Frame, run: () => T): T {
  const previous = active;
  active = frame;
  try {
    return run();
  } finally {
    active = previous;
  }
}

/**
 * The frame of the running callback.
 * @returns The frame.
 * @throws Error outside a rule, a setup or a metric.
 */
function current(): Frame {
  if (active === undefined) {
    throw new Error("this is available only in a rule, a setup or a metric of a built world");
  }

  return active;
}

/**
 * Refuses what the running callback may not do.
 * @param what - What was attempted.
 * @param where - Where it is allowed.
 * @returns Never.
 * @throws Error always.
 */
function refuse(what: string, where: string): never {
  throw new Error(`${what} is available only ${where}`);
}

// ---------------------------------------------------------------------------------------------
// Motes and lists
// ---------------------------------------------------------------------------------------------

const KIND = Symbol("kind");
const SLOT = Symbol("slot");

/** A mote of one kind in one slot, as a rule, the setup or a metric sees it. A subclass per kind defines the kind's fields as properties. */
class MoteHandle {
  readonly [KIND]: string;
  readonly [SLOT]: number;

  constructor(kind: string, slot: number) {
    this[KIND] = kind;
    this[SLOT] = slot;
  }

  get slot(): number {
    return this[SLOT];
  }

  get position(): readonly number[] {
    const { access, declaration, space } = current();

    return kindOf(declaration, this[KIND]).anchored
      ? space.centreOf(this[SLOT])
      : access.position(this[KIND], this[SLOT]);
  }

  get cell(): Mote<Fields> {
    const { access, declaration, space } = current();
    const own = kindOf(declaration, this[KIND]);
    if (own.anchored) {
      return moteOf(this, own.fields);
    }
    const cell = space.cellContaining(access.position(this[KIND], this[SLOT]));
    if (cell === undefined) {
      throw new RangeError(`the ${this[KIND]} in slot ${String(this[SLOT])} is outside the space`);
    }
    const patches = [...declaration.kinds.values()].filter((kind) => kind.anchored);
    const [only] = patches;
    if (only === undefined || patches.length !== 1) {
      throw new Error("cell needs a model with exactly one patch kind: use PatchKind.at(slot)");
    }

    return moteOf(handleOf(declaration, only.name, cell), only.fields);
  }

  neighbours(): MoteList<Fields> {
    const { declaration, space } = current();
    const kind = this.#patch(declaration);

    return listOf(
      Array.from(space.neighbours(this[SLOT]), (cell) =>
        moteOf(handleOf(declaration, kind.name, cell), kind.fields),
      ),
    );
  }

  within(radius: number): MoteList<Fields> {
    const { declaration, space } = current();
    const kind = this.#patch(declaration);

    return listOf(
      cellsWithin(space, this[SLOT], radius).map((cell) =>
        moteOf(handleOf(declaration, kind.name, cell), kind.fields),
      ),
    );
  }

  occupants<F extends Fields>(kind: AgentKind<F>): MoteList<F> {
    const { access, declaration } = current();
    this.#patch(declaration);
    const { fields } = kindOf(declaration, kind.name);

    return listOf(
      access
        .occupants(kind.name, this[SLOT])
        .map((slot) => moteOf<F>(handleOf(declaration, kind.name, slot), fields)),
    );
  }

  count(kind: AgentKind<Fields>): number {
    const { access, declaration } = current();
    this.#patch(declaration);

    return access.occupants(kind.name, this[SLOT]).length;
  }

  first<F extends Fields>(kind: AgentKind<F>): Mote<F> | undefined {
    return this.occupants(kind).at(0);
  }

  die(): void {
    current().access.kill(this[KIND], this[SLOT]);
  }

  moveTo(target: Mote<Fields> | readonly number[]): void {
    const { access, space } = current();
    access.moveTo(this[KIND], this[SLOT], isPoint(target) ? target : space.centreOf(target.slot));
  }

  /**
   * Checks the mote is a patch.
   * @param declaration - The model's declaration.
   * @returns Its kind.
   * @throws Error for a free mote.
   */
  #patch(declaration: Declaration): KindDeclaration {
    const kind = kindOf(declaration, this[KIND]);
    if (!kind.anchored) {
      throw new Error(`${kind.name} is a free kind: use its cell for the members of a patch`);
    }

    return kind;
  }
}

/** A handle class: `new` makes the handle of a mote. */
type HandleClass = new (kind: string, slot: number) => MoteHandle;

/**
 * Whether a target of `moveTo` or `spawn` is a point rather than a patch.
 * @param target - A patch or a point.
 * @returns True for a point.
 */
function isPoint(target: Mote<Fields> | readonly number[]): target is readonly number[] {
  return Array.isArray(target);
}

/**
 * Whether a handle has every field of its kind as a property, which its class defines, so it is the kind's mote.
 * @param handle - A handle.
 * @param fields - The fields of the handle's kind.
 * @returns True when every field is a property of the handle.
 */
function hasFields<F extends Fields>(handle: MoteHandle, fields: Fields): handle is MoteHandle & Mote<F> {
  return Object.keys(fields).every((field) => field in handle);
}

/**
 * A handle as the mote of its kind.
 * @param handle - A handle of a kind with these fields.
 * @param fields - The kind's fields.
 * @returns The mote.
 * @throws Error when the handle lacks a field, which its class always defines.
 */
function moteOf<F extends Fields>(handle: MoteHandle, fields: Fields): Mote<F> {
  if (!hasFields<F>(handle, fields)) {
    throw new Error("a mote handle lacks a field of its kind");
  }

  return handle;
}

/**
 * The handle of a mote.
 * @param declaration - The model's declaration.
 * @param kind - The kind's name.
 * @param slot - The slot.
 * @returns The handle.
 */
function handleOf(declaration: Declaration, kind: string, slot: number): MoteHandle {
  let handle = declaration.handles.get(kind);
  if (handle === undefined) {
    handle = fieldClass(kindOf(declaration, kind));
    declaration.handles.set(kind, handle);
  }

  return new handle(kind, slot);
}

/**
 * The handle class of a kind: a handle with a property for each field.
 * @param kind - The kind.
 * @returns The class.
 */
function fieldClass(kind: KindDeclaration): HandleClass {
  class KindHandle extends MoteHandle {}
  for (const field of Object.keys(kind.fields)) {
    Object.defineProperty(KindHandle.prototype, field, {
      get(this: MoteHandle): number {
        return current().access.read(kind.name, this[SLOT], field);
      },
      set(this: MoteHandle, value: number) {
        current().access.write(kind.name, this[SLOT], field, value);
      },
    });
  }

  return KindHandle;
}

/** A list of motes. */
class MoteListImpl<F extends Fields> implements MoteList<F> {
  readonly #items: readonly Mote<F>[];

  constructor(items: readonly Mote<F>[]) {
    this.#items = items;
  }

  get length(): number {
    return this.#items.length;
  }

  [Symbol.iterator](): Iterator<Mote<F>> {
    return this.#items[Symbol.iterator]();
  }

  at(index: number): Mote<F> | undefined {
    return this.#items.at(index);
  }

  sum(field: FieldRef): number {
    const { access } = current();
    let total = 0;
    for (const item of this.#items) {
      total += access.read(field.kind, item.slot, field.field);
    }

    return total;
  }

  countWhere(field: FieldRef, value: number): number {
    const { access } = current();
    let count = 0;
    for (const item of this.#items) {
      if (access.read(field.kind, item.slot, field.field) === value) {
        count++;
      }
    }

    return count;
  }

  best(field: FieldRef): MoteList<F> {
    const { access } = current();
    let greatest = Number.NEGATIVE_INFINITY;
    let best: Mote<F>[] = [];
    for (const item of this.#items) {
      const value = access.read(field.kind, item.slot, field.field);
      if (value > greatest) {
        greatest = value;
        best = [item];
      } else if (value === greatest) {
        best.push(item);
      }
    }

    return new MoteListImpl(best);
  }
}

/**
 * A list of motes.
 * @param items - The motes.
 * @returns The list.
 */
function listOf<F extends Fields>(items: readonly Mote<F>[]): MoteList<F> {
  return new MoteListImpl(items);
}

// ---------------------------------------------------------------------------------------------
// The functions of rules, setups and metrics
// ---------------------------------------------------------------------------------------------

/**
 * A float in [0, 1) from the engine's stream: the world's in a rule, the setup's in the setup.
 * @returns The draw.
 */
export function random(): number {
  return current().access.rng().nextFloat();
}

/**
 * Whether a draw is below a probability.
 * @param probability - The chance, from 0 to 1.
 * @returns `random() < probability`.
 */
export function chance(probability: number): boolean {
  return random() < probability;
}

/**
 * An unbiased integer in [0, bound).
 * @param bound - A whole number from 1 to 2^32.
 * @returns The draw.
 * @throws RangeError for any other bound.
 */
export function below(bound: number): number {
  return current().access.rng().nextInt(bound);
}

/** Something with a length and an element at each index: an array or a list of motes. */
export interface Indexed<T> {
  readonly length: number;
  at: (index: number) => T | undefined;
}

/**
 * One element chosen at random: one draw of `below(length)`.
 * @param list - A non-empty list.
 * @returns The element.
 * @throws RangeError for an empty list.
 */
export function pick<T>(list: Indexed<T>): T {
  const element = list.at(below(list.length));
  if (element === undefined) {
    throw new RangeError("pick needs a non-empty list");
  }

  return element;
}

/**
 * The integers from 0 up to a count, as doubles.
 * @param count - A non-negative whole number.
 * @returns `[0, 1, ..., count - 1]`.
 * @throws RangeError for a count that is not a non-negative whole number.
 */
export function range(count: number): number[] {
  if (!Number.isInteger(count) || count < 0) {
    throw new RangeError(`range takes a non-negative whole number, not ${String(count)}`);
  }

  return Array.from({ length: count }, (_, index) => index);
}

/**
 * The tick being computed.
 * @returns The tick.
 */
export function tick(): number {
  return current().access.tick();
}

/**
 * The number of living motes of a kind. Not in a rule.
 * @param kind - The kind.
 * @returns The count.
 */
export function count(kind: KindMembers<Fields>): number {
  return current().access.count(kind.name);
}

/**
 * The sum of a field over the living motes of a kind, in slot order. Not in a rule.
 * @param field - The field.
 * @returns The sum.
 */
export function total(field: FieldRef): number {
  return current().access.total(field.kind, field.field);
}

/**
 * Creates a free mote; in a synchronous rule it appears when the pass ends.
 * @param kind - A free kind.
 * @param fields - The fields that differ from the kind's initial values.
 * @param at - One coordinate per dimension, or a patch for its centre.
 */
export function spawn<F extends Fields>(
  kind: AgentKind<F>,
  fields: Readonly<Partial<Record<keyof F & string, number>>>,
  at: readonly number[] | Mote<Fields>,
): void {
  const { access, space } = current();
  const point = isPoint(at) ? at : space.centreOf(at.slot);
  const given = Object.entries(fields).filter(
    (entry): entry is [string, number] => typeof entry[1] === "number",
  );
  access.spawn(kind.name, { fields: Object.fromEntries(given), position: point });
}

/**
 * A point.
 * @param coordinates - One coordinate per dimension.
 * @returns The point.
 */
export function position(...coordinates: number[]): number[] {
  return coordinates;
}

/**
 * Asks to move some of a conserved field between two motes of the visited kind; requests settle together when the pass ends.
 * @param field - A conserved field of the visited kind.
 * @param from - The mote the amount leaves.
 * @param to - The mote it arrives at.
 * @param amount - How much is wanted, rounded down to the quantum and scaled down if the source cannot afford it.
 */
export function transfer(
  field: FieldRef,
  from: Mote<Fields>,
  to: Mote<Fields>,
  amount: number,
): void {
  current().access.transfer(field.kind, field.field, from.slot, to.slot, amount);
}

/**
 * The greatest whole number not above a number.
 * @param x - The number.
 * @returns The floor.
 */
export function floor(x: number): number {
  return Math.floor(x);
}

/**
 * The least whole number not below a number.
 * @param x - The number.
 * @returns The ceiling.
 */
export function ceil(x: number): number {
  return Math.ceil(x);
}

/**
 * The nearest whole number, halves rounding up: `floor(x + 0.5)`.
 * @param x - The number.
 * @returns The rounded number.
 */
export function nearest(x: number): number {
  return Math.floor(x + 0.5);
}

/**
 * The magnitude of a number.
 * @param x - The number.
 * @returns The magnitude.
 */
export function abs(x: number): number {
  return Math.abs(x);
}

/**
 * The lesser of two numbers.
 * @param a - A number.
 * @param b - A number.
 * @returns The lesser; NaN if either is NaN.
 */
export function min(a: number, b: number): number {
  return Math.min(a, b);
}

/**
 * The greater of two numbers.
 * @param a - A number.
 * @param b - A number.
 * @returns The greater; NaN if either is NaN.
 */
export function max(a: number, b: number): number {
  return Math.max(a, b);
}

/**
 * The square root, correctly rounded.
 * @param x - The number.
 * @returns The root.
 */
export function sqrt(x: number): number {
  return Math.sqrt(x);
}

/**
 * The remainder of a division with the sign of the dividend, as C's `fmod`.
 * @param a - The dividend.
 * @param b - The divisor.
 * @returns The remainder.
 */
export function fmod(a: number, b: number): number {
  return a % b;
}

// ---------------------------------------------------------------------------------------------
// Parameters
// ---------------------------------------------------------------------------------------------

/** The value chosen for a parameter in the running callback's world. */
function chosenValue(name: string): ParameterValue {
  const value = current().values[name];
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
 * A number a parameter or a literal stands for when a world is built.
 * @param what - What it is, for a message.
 * @param given - A number or a parameter.
 * @param values - The values of the world being built.
 * @returns The number.
 * @throws RangeError when the value is not a number.
 */
function numberFor(what: string, given: NumberOrParameter, values: Values): number {
  const value = typeof given === "number" ? given : values[given.name];
  if (typeof value !== "number") {
    throw new RangeError(`${what} is not a number`);
  }

  return value;
}

/**
 * Checks a value against a parameter's declaration.
 * @param id - The model's id.
 * @param name - The parameter's name.
 * @param spec - Its declaration.
 * @param value - The value.
 * @throws RangeError when the value is not one the parameter allows.
 */
function checkValue(id: string, name: string, spec: ParameterSpec, value: ParameterValue): void {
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
function resolveValues(declaration: Declaration, chosen: Values): Values {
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

// ---------------------------------------------------------------------------------------------
// Building a world
// ---------------------------------------------------------------------------------------------

/**
 * Whether a value names a neighbourhood.
 * @param value - Any parameter value.
 * @returns True for `"moore"` and `"von-neumann"`.
 */
function isNeighbourhood(value: ParameterValue): value is Neighbourhood {
  return value === "moore" || value === "von-neumann";
}

/**
 * The lattice a declaration describes, for some values.
 * @param declaration - The declaration.
 * @param values - The values of the world being built.
 * @returns The lattice and its axis sizes.
 * @throws Error when the model has no space.
 */
function latticeOf(
  declaration: Declaration,
  values: Values,
): { readonly space: Space; readonly sizes: readonly number[] } {
  const given = declaration.space;
  if (given === undefined) {
    throw new Error(`${declaration.id} has no space: declare one with torus or bounded`);
  }
  const sizes = given.sizes.map((size) => numberFor("a size of the space", size, values));
  const neighbourhood =
    typeof given.neighbourhood === "string" ? given.neighbourhood : values[given.neighbourhood.name];
  if (neighbourhood === undefined || !isNeighbourhood(neighbourhood)) {
    throw new RangeError("the neighbourhood is neither moore nor von-neumann");
  }

  return {
    sizes,
    space: createCubicLattice(
      sizes.map((size) => ({ size, wrap: given.wrap })),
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
function ruleAccess(visit: () => Visit): Access {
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
    transfer: (kind, field, from, to, amount) => {
      const here = visit();
      if (kind !== here.kind) {
        throw new RangeError(`transfer moves ${kind}.${field} but the rule visits ${here.kind}`);
      }
      here.context.transfer(field, from, to, amount);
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
function worldAccess(world: World, stream: Rng | undefined, writable: boolean): Access {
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
 * Builds a world from a declaration.
 * @param declaration - The declaration.
 * @param seed - The seed.
 * @param chosen - Values over the defaults.
 * @returns The world.
 */
function buildWorld(declaration: Declaration, seed: number, chosen: Values): ModelWorld {
  const values = resolveValues(declaration, chosen);
  const { space, sizes } = latticeOf(declaration, values);
  const seed32 = seed >>> 0;
  let visit: Visit | undefined;
  const ruleFrame: Frame = {
    access: ruleAccess(() => {
      if (visit === undefined) {
        throw new Error("no rule is running");
      }

      return visit;
    }),
    declaration,
    space,
    values,
  };
  const world = createWorld({
    kinds: [...declaration.kinds.values()].map((kind) => ({
      anchored: kind.anchored,
      fields: kind.fields,
      name: kind.name,
    })),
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
  const layers = declaration.layers.map((layer) => ({ ...layer }));
  const agentLayers = declaration.agentLayers.map((layer) => ({ ...layer }));
  const layerData = (kind: string, field: string): LayerData => {
    const { anchored } = kindOf(declaration, kind);
    const slots = Uint32Array.from(live().slots(kind));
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
      heading: Float64Array.from((layer.heading ?? []).flatMap((field) => read(field))),
      positions: Float64Array.from(
        Array.from(slots, (slot) => world.positionOf(layer.kind, slot)).flat(),
      ),
      size: Float64Array.from(layer.size === undefined ? [] : read(layer.size.field)),
      slots,
    };
  };

  return {
    agentData,
    agentLayers,
    cellContaining: (point) => space.cellContaining(point),
    get id() {
      return declaration.id;
    },
    layerBytes: (kind, field) => Uint8Array.from(layerData(kind, field).values),
    layerData,
    layers,
    metrics: () =>
      inFrame(readFrame, () => {
        live();

        return Object.fromEntries(
          [...declaration.metrics].map(([name, report]) => [name, report()]),
        );
      }),
    restore: (bytes) => {
      live().load(bytes);
    },
    run: (ticks) => {
      live().run(ticks);
    },
    get seed() {
      return seed32;
    },
    serialise: () => live().serialise(),
    space: (): SpaceDescription => ({
      axisSizes: Uint32Array.from(sizes),
      cellCount: space.cellCount,
      centres: Float64Array.from(range(space.cellCount).flatMap((cell) => space.centreOf(cell))),
      dimensions: space.dimensions,
    }),
    step: (ticks = 1) => {
      live().run(ticks);
    },
    [Symbol.dispose]: () => {
      disposed = true;
    },
    get tick() {
      return live().tick;
    },
    values,
  };
}

// ---------------------------------------------------------------------------------------------
// Declaring a model
// ---------------------------------------------------------------------------------------------

/**
 * Whether an object has a property for every field of a kind.
 * @param kind - The object.
 * @param fields - The kind's fields.
 * @returns True when it has them all.
 */
function hasRefs<F extends Fields>(
  kind: KindMembers<F>,
  fields: Fields,
): kind is KindMembers<F> & { readonly [K in keyof F]: FieldRef } {
  return Object.keys(fields).every((field) => field in kind);
}

/**
 * Declares a kind and makes the object a model's code names it by.
 * @param declaration - The model's declaration.
 * @param name - The kind's name.
 * @param anchored - Whether the kind has one mote per cell.
 * @param fields - Its fields.
 * @returns The kind, with a `FieldRef` for each field.
 * @throws RangeError for a name or field name that is not allowed or already used.
 */
function declareKind<F extends Fields>(
  declaration: Declaration,
  name: string,
  anchored: boolean,
  fields: F,
): PatchKind<F> {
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
  declaration.kinds.set(name, { anchored, fields, name });
  const members: KindMembers<F> = {
    all: () => {
      const { access, declaration: own, space } = current();
      const slots = anchored ? range(space.cellCount) : access.slots(name);

      return listOf(slots.map((slot) => moteOf<F>(handleOf(own, name, slot), fields)));
    },
    anchored,
    at: (slot) => moteOf<F>(handleOf(declaration, name, slot), fields),
    name,
  };
  const kind = Object.assign(
    members,
    Object.fromEntries(Object.keys(fields).map((field) => [field, { field, kind: name }])),
  );
  if (!hasRefs(kind, fields)) {
    throw new Error("a kind lacks a reference to a field");
  }

  return kind;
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
  declaration: Declaration,
  name: string,
  spec: ParameterSpec,
  initial: ParameterValue,
): void {
  checkName("a parameter", name, IDENTIFIER);
  if (declaration.parameters.has(name)) {
    throw new RangeError(`${declaration.id} already has a parameter ${name}`);
  }
  checkValue(declaration.id, name, spec, initial);
  declaration.parameters.set(name, spec);
  declaration.defaults.set(name, initial);
}

/**
 * A layer's range: both ends, or neither for a range fitted to what is shown.
 * @param what - What the range belongs to, for a message.
 * @param ends - The low and high ends, or `undefined`.
 * @returns The range.
 */
function rangeOf(what: string, ends: readonly [number | undefined, number | undefined]): LayerSpec["range"] {
  const [low, high] = ends;
  if (low === undefined && high === undefined) {
    return "auto";
  }
  if (low === undefined || high === undefined) {
    throw new RangeError(`${what} needs both ends of its range or neither`);
  }

  return [low, high];
}

/**
 * Checks that a kind has a field.
 * @param kind - The kind.
 * @param field - The field's name.
 * @throws RangeError when it has not.
 */
function checkField(kind: KindDeclaration, field: string): void {
  if (!(field in kind.fields)) {
    throw new RangeError(`${kind.name} has no field ${field}`);
  }
}

/**
 * Declares a model.
 * @param id - Lower-case words joined by hyphens or underscores, used in links.
 * @param options - Title, summary, category and baseline length.
 * @returns The model, to which parameters, a space, kinds, a setup, rules, metrics and layers are declared.
 * @throws RangeError for an id that is not a name.
 */
export function model(id: string, options: ModelOptions = {}): Model {
  checkName("the model id", id, MODEL_ID);
  const declaration: Declaration = {
    agentLayers: [],
    defaults: new Map(),
    handles: new Map(),
    id,
    kinds: new Map(),
    layers: [],
    metrics: new Map(),
    options,
    parameters: new Map(),
    rules: [],
    setup: undefined,
    space: undefined,
  };
  const declareSpace = (
    wrap: boolean,
    sizes: readonly NumberOrParameter[],
    neighbourhood: Neighbourhood | Parameter,
  ): void => {
    if (declaration.space !== undefined) {
      throw new Error(`${id} already has a space`);
    }
    declaration.space = { neighbourhood, sizes, wrap };
  };

  return {
    agentLayer: (kind, label, layerOptions) => {
      const declared = kindOf(declaration, kind.name);
      if (declared.anchored) {
        throw new RangeError(`${kind.name} is a patch kind: draw it with layer`);
      }
      if ((layerOptions.class === undefined) === (layerOptions.colourBy === undefined)) {
        throw new RangeError("an agent layer needs exactly one of class and colourBy");
      }
      for (const field of [
        layerOptions.colourBy,
        layerOptions.sizeBy,
        ...(layerOptions.heading ?? []),
      ]) {
        if (field !== undefined) {
          checkField(declared, field);
        }
      }
      const { colourBy } = layerOptions;
      const colour: AgentLayerSpec["colour"] =
        colourBy === undefined
          ? { by: "class", class: layerOptions.class ?? 0 }
          : {
              by: "field",
              field: colourBy,
              palette: layerOptions.palette ?? "sequential",
              range: rangeOf("colourRange", layerOptions.colourRange ?? [undefined, undefined]),
            };
      declaration.agentLayers.push({
        colour,
        ...(layerOptions.heading === undefined ? {} : { heading: [...layerOptions.heading] }),
        kind: kind.name,
        label,
        ...(layerOptions.sizeBy === undefined
          ? {}
          : {
              size: {
                field: layerOptions.sizeBy,
                range: rangeOf("sizeRange", layerOptions.sizeRange ?? [undefined, undefined]),
              },
            }),
      });
    },
    agents: (name, fields) => declareKind(declaration, name, false, fields),
    bounded: (sizes, neighbourhood = "moore") => {
      declareSpace(false, sizes, neighbourhood);
    },
    build: (seed, values = {}) => buildWorld(declaration, seed, values),
    choice: (name, initial, choices) => {
      declareParameter(declaration, name, { choices: [...choices], kind: "choice" }, initial);

      return new ChoiceParameter(name);
    },
    definition: () => ({
      agentLayers: declaration.agentLayers.map((layer) => ({ ...layer })),
      baselineTicks: options.baselineTicks ?? DEFAULT_BASELINE_TICKS,
      category: options.category ?? "showcase",
      defaults: Object.fromEntries(declaration.defaults),
      id,
      layers: declaration.layers.map((layer) => ({ ...layer })),
      parameters: Object.fromEntries(declaration.parameters),
      summary: options.summary ?? "",
      title: options.title ?? id,
    }),
    id,
    integer: (name, initial, min, max, unit) => {
      declareParameter(
        declaration,
        name,
        { kind: "integer", max, min, ...(unit === undefined ? {} : { unit }) },
        initial,
      );

      return new NumberParameter(name);
    },
    layer: (field, label, palette, min, max) => {
      if (!kindOf(declaration, field.kind).anchored) {
        throw new RangeError(`${field.kind} is a free kind: draw it with agentLayer`);
      }
      declaration.layers.push({
        field: field.field,
        kind: field.kind,
        label,
        palette,
        range: rangeOf("a layer", [min, max]),
      });
    },
    metric: (name, run) => {
      checkName("a metric", name, METRIC_NAME);
      if (declaration.metrics.has(name)) {
        throw new RangeError(`${id} already has a metric ${name}`);
      }
      declaration.metrics.set(name, run);
    },
    patches: (name, fields) => declareKind(declaration, name, true, fields),
    real: (name, initial, min, max, realOptions = {}) => {
      declareParameter(
        declaration,
        name,
        {
          kind: "real",
          max,
          min,
          ...(realOptions.scale === undefined ? {} : { scale: realOptions.scale }),
          ...(realOptions.unit === undefined ? {} : { unit: realOptions.unit }),
        },
        initial,
      );

      return new NumberParameter(name);
    },
    rule: (name, kind, mode, run, period = 1) => {
      const { fields } = kindOf(declaration, kind.name);
      declaration.rules.push({
        kind: kind.name,
        mode,
        name,
        period,
        run: (handle) => {
          run(moteOf(handle, fields));
        },
      });
    },
    setup: (salt, run) => {
      if (declaration.setup !== undefined) {
        throw new Error(`${id} already has a setup`);
      }
      declaration.setup = { run, salt };
    },
    torus: (sizes, neighbourhood = "moore") => {
      declareSpace(true, sizes, neighbourhood);
    },
  };
}
