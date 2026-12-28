import type { Neighbourhood, OrbitalBodyKind } from "../space.ts";
import type { FieldSpec } from "../world.ts";
import type {
  ModelCategory,
  ModelDefinition,
  ModelWorld,
  PaletteName,
  ParameterValue,
  Values,
} from "../models.ts";

/** How a rule visits the motes of its kind. */
export type RuleMode = "sequential" | "synchronous";

/** A rule that runs on some ticks only: it runs on ticks that are a multiple of the period. */
export interface Schedule {
  /** How the motes are visited. */
  readonly mode: RuleMode;
  /** At least 1; 1 when absent. */
  readonly period?: number;
  /** Visits only the cells woken for the tick and those within this many steps of them, instead of every mote: a non-negative whole number. A rule over a tier of more cells than one tick may visit needs it. */
  readonly halo?: number;
}

/** The fields of a kind by name, each declared with `u8`, `i32`, `f64` or `conserved`. */
export type Fields = Readonly<Record<string, FieldSpec>>;

/** A field of a kind: what a layer, a sum, a write or a transfer names. */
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

/** A named number of a model that is no slider: a fixed number, or one worked out from the parameters and other constants. Its value is that of the world whose callback is running. */
export interface Constant {
  /** The constant's name. */
  readonly name: string;
  /**
   * The number it is in the world whose rule, setup or metric is running.
   * @throws Error outside such a callback; RangeError when it is not a number.
   */
  readonly value: number;
}

/** A parameter or a constant given where a number is wanted when a world is built. */
export type NumberOrParameter = number | Parameter<number> | Constant;

/** The size of an axis: a number, a parameter, a constant, or a function of no arguments that reads them and gives a number, called when a world is built. A size is a whole number of at least 1. */
export type SpaceSize = NumberOrParameter | (() => number);

/** One end of a layer's range: a number, a parameter, a constant, or a function of no arguments that reads them and gives a number, called when a world is built. */
export type LayerBound = NumberOrParameter | (() => number);

/** Something with a length and an element at each index: an array or a list of motes. */
export interface Indexed<T> {
  readonly length: number;
  at: (index: number) => T | undefined;
}

/** Whatever names a kind: a kind of any fields. */
export interface KindRef {
  /** The kind's name. */
  readonly name: string;
}

/** What a function that takes a mote of any kind reads of it: where it is. Every `Mote<F>` is one, whatever its fields. */
export interface MoteReference {
  /** The mote's slot in its kind's storage: the cell for a patch. */
  readonly slot: number;
  /** The mote's position: the centre of its cell for a patch. */
  readonly position: readonly number[];
}

/**
 * A mote seen from a rule, the setup or a metric: its fields as read-only properties, and the members below. The type parameter is the fields of the mote's own kind, so the patches a patch has are of its own kind, as `PatchKind.at` and `PatchKind.all` give them.
 */
export interface MoteMembers<F extends Fields = Fields> {
  /** The mote's slot in its kind's storage: the cell for a patch. */
  readonly slot: number;
  /** The mote's position: the centre of its cell for a patch. Of another free mote only in the setup and in metrics. */
  readonly position: readonly number[];
  /**
   * The patch under a free mote, or the patch itself, with the fields of no kind in particular. `PatchKind.at(cellIndex(mote))` is the same patch with its kind's fields, and the only one for a model with more than one patch kind.
   */
  readonly cell: Mote<Fields>;
  /**
   * Writes a field of the mote. In a synchronous rule it takes effect when the pass ends; a write to another mote needs a sequential rule, and a conserved field is only moved by `transfer`.
   * @param field - A field of the mote's kind.
   * @param value - The new value.
   * @throws RangeError for a field of another kind.
   */
  set: (field: FieldRef, value: number) => void;
  /**
   * The patches next to a patch, in the engine's order.
   * @returns The neighbouring patches.
   */
  neighbours: () => MoteList<F>;
  /**
   * The patches within some steps of a patch, itself first.
   * @param radius - A non-negative integer.
   * @returns The patches.
   */
  within: (radius: number) => MoteList<F>;
  /**
   * The living free motes of a kind within a radius of this mote's position in a continuous space, boundary included, measured the shorter way round each wrapped axis. A free mote of the kind at the centre, this mote itself included, is among them. In a synchronous rule, where the motes were when the pass began.
   * @param kind - A free kind.
   * @param radius - The radius, finite and not negative.
   * @returns The motes, in slot order.
   * @throws RangeError when the space is not continuous or the radius is negative or not finite.
   */
  near: <G extends Fields>(kind: AgentKind<G>, radius: number) => MoteList<G>;
  /**
   * The living free motes of a kind on a patch, in slot order.
   * @param kind - A free kind.
   * @returns The motes.
   */
  occupants: <G extends Fields>(kind: AgentKind<G>) => MoteList<G>;
  /**
   * The number of living free motes of a kind on a patch.
   * @param kind - A free kind.
   * @returns The count.
   */
  count: (kind: KindRef) => number;
  /**
   * The first living free mote of a kind on a patch.
   * @param kind - A free kind.
   * @returns The mote, or `undefined` when there is none; `firstOccupant` is the one that is never `undefined`.
   */
  first: <G extends Fields>(kind: AgentKind<G>) => Mote<G> | undefined;
  /**
   * The first living free mote of a kind on a patch, for a caller that has checked there is one with `count`.
   * @param kind - A free kind.
   * @returns The mote.
   * @throws RangeError when there is none.
   */
  firstOccupant: <G extends Fields>(kind: AgentKind<G>) => Mote<G>;
  /** Removes the mote. A rule may remove another mote only when it is sequential. */
  die: () => void;
  /**
   * Moves the visited free mote.
   * @param target - A patch, or one coordinate per dimension.
   */
  moveTo: (target: MoteReference | readonly number[]) => void;
  /** Lowers the mote's pen, so its moves draw; in a rule only the visited mote's. In a synchronous rule a mote's last move of the pass is drawn, from where it was when the pass began. */
  penDown: () => void;
  /** Raises the mote's pen, so its moves draw nothing. */
  penUp: () => void;
  /**
   * Sets the colour of the mote's pen.
   * @param colour - A class of the renderer's palette counted from 0: a whole number below 2^32.
   */
  setPenColour: (colour: number) => void;
  /**
   * Sets the width of the mote's pen.
   * @param width - Finite and positive, in the units of the space.
   */
  setPenWidth: (width: number) => void;
  /** Removes every stroke the mote has drawn; in a synchronous rule as the pass ends. */
  clearDrawing: () => void;
}

/** A mote of a kind: its fields (read-only properties; write with `set`) and `MoteMembers`. */
export type Mote<F extends Fields> = MoteMembers<F> & { readonly [K in keyof F]: number };

/** Motes in an order, with the reporters of the dialect. */
export interface MoteList<F extends Fields> extends Iterable<Mote<F>> {
  /** How many motes. */
  readonly length: number;
  /**
   * The mote at an index.
   * @param index - A whole number; negative counts from the end.
   * @returns The mote, or `undefined` past the ends.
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
   * The motes of this kind in a cell: a free kind's, in slot order, or a patch kind's own patch.
   * @param cell - A cell index.
   * @returns The motes.
   * @throws RangeError for a cell outside the space.
   */
  occupantsAt: (cell: number) => MoteList<F>;
  /**
   * The living motes of a kind ordered by the cell they stand in and then by slot, which is the order a metric sums the motes of a free kind in when it must match a registered model that visits cell by cell. Of a patch kind it is the same as `all`.
   * @returns The motes.
   */
  byCell: () => MoteList<F>;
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
  /** The range of `colourBy`, each end evaluated for each world built as a cell layer's are; fitted to what is shown when absent. */
  readonly colourRange?: readonly [LayerBound, LayerBound];
  /** The field sizing each mark, its low end smallest. */
  readonly sizeBy?: string;
  /** The range of `sizeBy`, as `colourRange` is of `colourBy`. */
  readonly sizeRange?: readonly [LayerBound, LayerBound];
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

/** An integer parameter: a default on `[min, max]`. */
export interface IntegerOptions {
  /** The default. */
  readonly initial: number;
  /** The least value. */
  readonly min: number;
  /** The greatest value. */
  readonly max: number;
  /** What the value is measured in. */
  readonly unit?: string;
}

/** A real parameter: a default on `[min, max]`, linear or logarithmic. */
export interface RealOptions extends IntegerOptions {
  /** How a slider spans the range. */
  readonly scale?: "linear" | "log";
}

/** A parameter that is one of a list. */
export interface ChoiceOptions {
  /** The default, one of the choices. */
  readonly initial: ParameterValue;
  /** The choices, numbers or texts. */
  readonly choices: readonly ParameterValue[];
}

/** A body of a star system that comes before a ring's sectors and docks: the star or a planet. */
export interface Body {
  /** Its name in an interface. */
  readonly name: string;
  /** What it is. */
  readonly kind: OrbitalBodyKind;
  /** Its distance from the star, in astronomical units: 0 for the star. */
  readonly au: number;
  /** Its angle about the star at tick 0, in radians. */
  readonly angle: number;
  /** The angle it turns about the star each tick, in radians. */
  readonly speed: number;
}

/** The star system of a topopolis ring: the star and the planets, then the ring's sectors and docks. */
export interface RingSystem {
  /** The star's name. */
  readonly star: string;
  /** The star and the planets, in cell order. */
  readonly bodies: readonly Body[];
  /** The tier whose space is the topopolis. */
  readonly ring: Tier;
  /** How many sectors, a whole number of at least 1. */
  readonly sectors: number;
  /** The angle, in radians, that the ring's bodies turn about the star each tick. */
  readonly spin: number;
}

/** A coupling between two tiers: the tiers, how often it runs, the conserved fields it keeps a ledger of and its hooks. */
export interface Coupling {
  /** The tier above. */
  readonly parent: Tier;
  /** The tier below. */
  readonly child: Tier;
  /** The parent's ticks per run of the coupling, at least 1. */
  readonly period: number;
  /** Pairs of a conserved field of the parent and one of the child, of one quantum. */
  readonly ledgers: readonly (readonly [FieldRef, FieldRef])[];
}

/** A reporter of what a field is at a cell of a segment nothing simulates in detail: of the ring's segment, and the cell's axial, circumferential and radial place in it. */
export type SegmentReporter = (
  segment: number,
  axial: number,
  circ: number,
  shell: number,
) => number;

/** How a topopolis ring and the star system around it are drawn: which tiers they are, and what the model knows of any segment and any body. Everything but the ring may be left out, and what is left out is not shown. */
export interface Projection {
  /** The tier whose space is the ring. */
  readonly ring: Tier;
  /** The tier, also a topopolis, that simulates some of the ring's segments in detail; without one the ring's own cells are drawn. */
  readonly window?: Tier;
  /** The ring's segment that a segment of the window is; given exactly when `window` is. The window's middle segment is the focus. */
  readonly segment?: (local: number) => number;
  /** The parameter that chooses the focus, so an interface can offer to simulate another segment. */
  readonly focus?: Parameter<number>;
  /** The field holding each body's temperature in kelvin, of a patch kind of the star system around the ring. */
  readonly temperature?: FieldRef;
  /** The field holding each body's alert, from 0 to 1. */
  readonly alert?: FieldRef;
  /** The field holding each body's population. */
  readonly population?: FieldRef;
  /** How light it is in a segment, from 0 at night to 1 by day. */
  readonly day?: (segment: number) => number;
  /** The climate zone of a segment, a whole number from 0. */
  readonly climate?: (segment: number) => number;
  /** The template of a segment, a whole number from 0. */
  readonly template?: (segment: number) => number;
  /** What a field of the window is at a cell of a segment outside it; a field not listed has no value there. */
  readonly elsewhere?: readonly (readonly [FieldRef, SegmentReporter])[];
}

/** A signal to queue: the channel it travels on, a whole number saying what it means, the cell it leaves (`source`) and the cell it arrives at (`target`), the tick it arrives on and the number it carries. */
export interface Emission {
  readonly channel: number;
  readonly kind: number;
  readonly source: number;
  readonly target: number;
  readonly arrives: number;
  readonly value: number;
}

/** The members that declare a world: its space, its kinds, its setup and its rules. A model of one world has them itself; a model of tiers has them on each tier. */
export interface TierMembers {
  /**
   * Declares the space: a cubic lattice whose axes all wrap.
   * @param sizes - The cells along each axis: numbers, parameters or functions of the parameters.
   * @param neighbourhood - Which cells are neighbours, or a choice parameter giving it; `moore` when absent.
   */
  torus: (sizes: readonly SpaceSize[], neighbourhood?: Neighbourhood | Parameter) => void;
  /**
   * Declares the space: a cubic lattice with open edges.
   * @param sizes - The cells along each axis: numbers, parameters or functions of the parameters.
   * @param neighbourhood - Which cells are neighbours, or a choice parameter giving it; `moore` when absent.
   */
  bounded: (sizes: readonly SpaceSize[], neighbourhood?: Neighbourhood | Parameter) => void;
  /**
   * Declares the space: a geodesic sphere, whose cells are the vertices of an icosahedron with each edge divided into `frequency` segments and projected onto the unit sphere, so there are ten times the square of the frequency plus two of them. A position is a point of the unit sphere with three coordinates, and the neighbours of a cell are those the subdivision gives it.
   * @param frequency - The segments of each edge: a number, a parameter or a function of the parameters, a whole number of at least 1.
   * @throws Error when the model already has a space.
   */
  sphere: (frequency: SpaceSize) => void;
  /**
   * Declares the space: a lattice of pointy-top hexagons of circumradius 1 in axial coordinates, `columns` along q and `rows` along r, cell `q + r * columns` centred at x = sqrt(3) (q + r / 2), y = 1.5 r. A position is a point of that plane with two coordinates, a cell holds the points nearer its centre than any other's, and the neighbours of a cell are the six hexagons around it. When the axes wrap the lattice is a periodic parallelogram, and a cell on one edge is a neighbour of the cells across the other.
   * @param columns - The cells along q: a number, a parameter or a function of the parameters, a whole number of at least 1.
   * @param rows - The cells along r, likewise.
   * @param wrapped - Whether both axes wrap, or a function of the parameters that says so, called once for each world; true when absent.
   * @throws Error when the tier already has a space.
   */
  hex: (columns: SpaceSize, rows: SpaceSize, wrapped?: boolean | (() => boolean)) => void;
  /**
   * Declares the space: a continuous space of `dimensions` axes, each `extent` long, cut into cubic bins of side `bin` that are its cells. A position is any point with a coordinate per axis in [0, extent), held exactly; along a wrapped axis a position past one end is folded back in, and along an open one it is refused. `near` finds the free motes within a radius by visiting only the bins a ball can reach.
   * @param dimensions - The number of axes: a number, a parameter or a function of the parameters, a whole number of at least 1.
   * @param extent - The length of every axis: a number, a parameter or a function of the parameters, finite and positive.
   * @param bin - The side of a bin, likewise finite and positive.
   * @param wrapped - Whether every axis wraps, or a function of the parameters that says so, called once for each world; true when absent.
   * @throws Error when the tier already has a space.
   */
  continuous: (
    dimensions: SpaceSize,
    extent: SpaceSize,
    bin: SpaceSize,
    wrapped?: boolean | (() => boolean),
  ) => void;
  /**
   * Declares the space: a small-world network, a ring of nodes each linked to the `reach` nodes either side, with each link to a farther node rewired to a random node with probability `rewiring`. A node is a cell and a position is one coordinate, the node's index.
   * @param nodes - The number of nodes: a number, a parameter or a function of the parameters, a whole number of at least 3.
   * @param reach - The links to each side before rewiring, likewise a whole number with `2 * reach + 2` at most `nodes`.
   * @param rewiring - The chance, from 0 to 1, that a link is rewired: a number, a parameter or a function of the parameters.
   * @param salt - Combined with the world's seed (`seed ^ salt`) to seed the stream that wires the network, which is never the world's own.
   * @throws Error when the model already has a space.
   */
  smallWorld: (nodes: SpaceSize, reach: SpaceSize, rewiring: SpaceSize, salt: number) => void;
  /**
   * Declares the space: a cubic lattice whose axes all wrap or none does, as a function of the parameters says when a world is built.
   * @param wrapped - Gives true for a torus and false for open edges. It reads the parameters and is called once for each world, so a choice parameter can select between them.
   * @param sizes - The cells along each axis: numbers, parameters or functions of the parameters.
   * @param neighbourhood - Which cells are neighbours, or a choice parameter giving it; `moore` when absent.
   */
  space: (
    wrapped: () => boolean,
    sizes: readonly SpaceSize[],
    neighbourhood?: Neighbourhood | Parameter,
  ) => void;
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
   * @param schedule - Whether each mote sees the writes before it (`sequential`) or the state from the start (`synchronous`), or that with a period.
   * @param run - The rule, applied to one mote.
   */
  rule: <F extends Fields>(
    name: string,
    kind: PatchKind<F> | AgentKind<F>,
    schedule: RuleMode | Readonly<Schedule>,
    run: (me: Mote<F>) => void,
  ) => void;
  /**
   * Declares the space: a torus-knot topopolis in the engine's canonical geometry, a ring of segments around the star, each a cylinder of axial, circumferential and radial cells. A cell is numbered segment by segment, then axial, circumferential and radial within a segment, the last fastest.
   * @param segments - The segments of the ring: a number, a parameter or a function of the parameters, a whole number of at least 3.
   * @param axial - The cells along a segment, a whole number of at least 1.
   * @param circumferential - The cells around a segment, a whole number of at least 1.
   * @param shells - The radial shells, a whole number of at least 1.
   * @throws Error when the tier already has a space.
   */
  topopolis: (
    segments: SpaceSize,
    axial: SpaceSize,
    circumferential: SpaceSize,
    shells: SpaceSize,
  ) => void;
  /**
   * Declares the space: the star system of another tier's topopolis, its cells the given bodies in order, then the ring's sectors along its centreline, then a body at each of the ring's docks, every one of the ring's bodies turning about the star by `spin` each tick. A position is a point in astronomical units.
   * @param system - The star's name, the star and the planets in cell order, the tier whose space is the topopolis, how many sectors (a whole number of at least 1) and the angle in radians the ring's bodies turn each tick.
   * @throws Error when the tier already has a space.
   */
  ringSystem: (system: Readonly<RingSystem>) => void;
}

/** A tier of a model: a world of its own in the model's atlas, declared with the members of a world. */
export interface Tier extends TierMembers {
  /** The tier's name. */
  readonly name: string;
}

/** The members of a model. */
export interface Model extends TierMembers {
  /** The model's id. */
  readonly id: string;
  /**
   * Declares an integer parameter.
   * @param name - A lower-case name with underscores.
   * @param options - The default, the range and the unit.
   * @returns The parameter.
   * @throws RangeError for a default outside the range or a name already used.
   */
  integer: (name: string, options: Readonly<IntegerOptions>) => Parameter<number>;
  /**
   * Declares a real parameter.
   * @param name - A lower-case name with underscores.
   * @param options - The default, the range, the scale and the unit.
   * @returns The parameter.
   * @throws RangeError for a default outside the range or a name already used.
   */
  real: (name: string, options: Readonly<RealOptions>) => Parameter<number>;
  /**
   * Declares a parameter that is one of a list.
   * @param name - A lower-case name with underscores.
   * @param options - The default and the choices.
   * @returns The parameter.
   * @throws RangeError for a default that is not a choice or a name already used.
   */
  choice: (name: string, options: Readonly<ChoiceOptions>) => Parameter;
  /**
   * Declares a constant: a number a model uses under one name, in its spaces, its layers' ranges and its callbacks. It is not a parameter, so neither the model's definition nor its values list it.
   * @param name - Letters, digits and underscores, starting with a letter: `SIDE`, `sideLength` and `side_length` will all do.
   * @param value - The number, a parameter, another constant, or a function of no arguments that reads them and nothing else and gives a number. It is worked out for the world whose callback reads it.
   * @returns The constant.
   * @throws RangeError for a name a parameter or another constant has, or a value that can be no number.
   */
  constant: (name: string, value: NumberOrParameter | (() => number)) => Constant;
  /**
   * Declares a tier: a world of its own, stepped in declaration order with the others in one atlas. A model is either one world, declared on the model itself, or tiers, each declared with `tier` before anything is declared to it.
   * @param name - A lower-case name with underscores.
   * @returns The tier.
   * @throws Error when the model is already declared as one world; RangeError for a name already used.
   */
  tier: (name: string) => Tier;
  /**
   * Declares a coupling between two tiers: each run of it, its `down` hook runs before the child steps and its `up` hook after, and the ledgers keep each pair of conserved fields' total across the two tiers. A hook reads and writes any kind of either tier, and `watermark` records when it synchronised a cell.
   * @param name - Lower-case words joined by hyphens or underscores.
   * @param coupling - The parent and the child, the period and the ledgers.
   * @throws RangeError for a tier of another model, a name already used, or a ledger whose fields are not of the parent and the child.
   */
  coupling: (name: string, coupling: Readonly<Coupling>) => void;
  /**
   * Declares what a coupling does before the child steps.
   * @param name - The coupling's name.
   * @param run - The hook.
   * @throws Error for a coupling not declared, or one that already has the hook.
   */
  down: (name: string, run: () => void) => void;
  /**
   * Declares what a coupling does after the child steps.
   * @param name - The coupling's name.
   * @param run - The hook.
   * @throws Error for a coupling not declared, or one that already has the hook.
   */
  up: (name: string, run: () => void) => void;
  /**
   * Declares how the model's topopolis ring and the star system around it are drawn. Its reporters read the world as metrics do, change nothing and are evaluated only when something is drawn. A model with a topopolis that declares none is drawn with the ring of its first layer's kind, every segment from its own cells.
   * @param view - The tiers, and what the model knows of any segment and any body.
   * @throws Error when the model already has a projection; RangeError for a tier, a kind or a parameter of another model, a window without `segment`, or a field that is not of a patch kind of the tier it is read from.
   */
  projection: (view: Readonly<Projection>) => void;
  /**
   * Declares a named number summarising the state. It may use `count`, `total`, `tick`, a list's reporters and arithmetic.
   * @param name - The metric's name.
   * @param run - The reporter.
   */
  metric: (name: string, run: () => number) => void;
  /**
   * Declares a drawable layer of a field: of every patch for a patches kind, of every living mote in slot order for a free kind.
   * @param field - The field.
   * @param label - Its name in an interface.
   * @param palette - How values become colours.
   * @param bounds - The values mapped to the ends of the palette, each a number, a parameter or a function of the parameters that is evaluated for each world built; fitted to what is shown when absent.
   * @throws RangeError when a world is built whose low end is not below its high end.
   */
  layer: (
    field: FieldRef,
    label: string,
    palette: PaletteName,
    bounds?: readonly [LayerBound, LayerBound],
  ) => void;
  /**
   * Declares a drawable layer of free motes.
   * @param kind - The free kind drawn.
   * @param label - Its name in an interface.
   * @param options - Colour, size and heading.
   * @throws RangeError unless exactly one of `class` and `colourBy` is given, or for a field the kind lacks; and when a world is built, for a range whose low end is not below its high end.
   */
  agentLayer: (kind: KindRef, label: string, options: Readonly<AgentLayerOptions>) => void;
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
