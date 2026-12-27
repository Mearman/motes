import type { Rng } from "../functions.ts";
import type { Link, OrbitalBodyKind, Space } from "../space.ts";
import type {
  AgentLayerSpec,
  LayerSpec,
  ParameterSpec,
  ParameterValue,
  Values,
} from "../models.ts";
import type { Signal, SpawnInit } from "../world.ts";
import type { HandleClass, MoteHandle } from "./motes.ts";
import type {
  Fields,
  FieldRef,
  LayerBound,
  ModelOptions,
  SpaceSize,
  Parameter,
  RuleMode,
  SegmentReporter,
} from "./types.ts";
import type { Neighbourhood } from "../space.ts";
import { CELL, noSuch } from "./no-such.ts";
import type { Work } from "./work.ts";

/** A kind as declared. */
export interface KindDeclaration {
  readonly name: string;
  readonly anchored: boolean;
  readonly fields: Fields;
  /** The index of the tier the kind lives in: 0 for a model of one world. */
  readonly tier: number;
}

/** A rule as declared: `run` takes the handle of the visited mote. */
export interface RuleDeclaration {
  readonly name: string;
  readonly kind: string;
  readonly mode: RuleMode;
  readonly period: number;
  /** Present for a rule that visits only the woken cells and the cells within this many steps of them, as `active` scope does; absent for a rule that visits every mote. */
  readonly halo?: number;
  readonly run: (handle: MoteHandle) => void;
}

/** A cubic lattice as declared: its sizes and neighbourhood may be parameters, resolved when a world is built. */
export interface LatticeDeclaration {
  readonly shape: "lattice";
  /** Whether every axis wraps, or a function of the parameters that says so, called when a world is built. */
  readonly wrap: boolean | (() => boolean);
  readonly sizes: readonly SpaceSize[];
  readonly neighbourhood: Neighbourhood | Parameter;
}

/** A small-world network as declared: each count and the rewiring may be a parameter or a function of the parameters, resolved when a world is built. */
export interface SmallWorldDeclaration {
  readonly shape: "smallWorld";
  readonly nodes: SpaceSize;
  readonly reach: SpaceSize;
  readonly rewiring: SpaceSize;
  /** Combined with the world's seed to seed the stream that wires the network, so it is separate from the world's own. */
  readonly salt: number;
}

/** A geodesic sphere as declared: its frequency may be a parameter or a function of the parameters, resolved when a world is built. */
export interface SphereDeclaration {
  readonly shape: "sphere";
  readonly frequency: SpaceSize;
}

/** A hexagonal lattice as declared: its columns and rows may be parameters or functions of the parameters, and whether it wraps a function of them, resolved when a world is built. */
export interface HexDeclaration {
  readonly shape: "hex";
  readonly columns: SpaceSize;
  readonly rows: SpaceSize;
  /** Whether both axes wrap, or a function of the parameters that says so, called when a world is built. */
  readonly wrap: boolean | (() => boolean);
}

/** A torus-knot topopolis as declared, in the engine's canonical geometry: each count may be a parameter or a function of the parameters, resolved when a world is built. */
export interface TopopolisDeclaration {
  readonly shape: "topopolis";
  readonly segments: SpaceSize;
  readonly axial: SpaceSize;
  readonly circumferential: SpaceSize;
  readonly shells: SpaceSize;
}

/** A body of a star system as declared: everything but where the engine puts a ring's sectors and docks. */
export interface BodyDeclaration {
  readonly name: string;
  readonly kind: OrbitalBodyKind;
  readonly au: number;
  readonly angle: number;
  readonly speed: number;
}

/** The star system of a topopolis ring as declared: its bodies before the ring's, the tier whose topopolis is the ring, and how its sectors are placed and turn. */
export interface RingSystemDeclaration {
  readonly shape: "ringSystem";
  readonly star: string;
  readonly bodies: readonly BodyDeclaration[];
  /** The index of the tier whose space is the ring. */
  readonly ring: number;
  readonly sectors: number;
  readonly spin: number;
}

/** A continuous space as declared: its axis count, extent and bin may be parameters or functions of them, and whether it wraps a function of them, resolved when a world is built. */
export interface ContinuousDeclaration {
  readonly shape: "continuous";
  readonly dimensions: SpaceSize;
  readonly extent: SpaceSize;
  readonly bin: SpaceSize;
  readonly wrap: boolean | (() => boolean);
}

/** The space as declared. */
export type SpaceDeclaration =
  | ContinuousDeclaration
  | HexDeclaration
  | LatticeDeclaration
  | SmallWorldDeclaration
  | SphereDeclaration
  | TopopolisDeclaration
  | RingSystemDeclaration;

/** A tier of a model as declared: a world of its own, with its space, rules and setup. A model of one world has one tier with no name. */
export interface TierDeclaration {
  /** The tier's name; absent for the one tier of a model of one world. */
  readonly name: string | undefined;
  readonly rules: RuleDeclaration[];
  space: SpaceDeclaration | undefined;
  setup: { readonly salt: number; readonly run: () => void } | undefined;
}

/** A coupling between two tiers as declared: its ledgers of conserved fields, and the hooks run before the child's step (`down`) and after it (`up`). */
export interface CouplingDeclaration {
  readonly name: string;
  readonly parent: number;
  readonly child: number;
  readonly period: number;
  readonly ledgers: readonly (readonly [FieldRef, FieldRef])[];
  /** Runs before the child steps, once declared. */
  down: (() => void) | undefined;
  /** Runs after the child steps, once declared. */
  up: (() => void) | undefined;
}

/** The window of a projection as declared: the tier that simulates some of the ring's segments in detail, which of them each of its segments is, and what its fields are at a cell of any other segment. */
export interface WindowDeclaration {
  readonly tier: number;
  readonly segment: (local: number) => number;
  readonly elsewhere: readonly (readonly [FieldRef, SegmentReporter])[];
}

/** How a topopolis ring and its star system are drawn, as declared. */
export interface ProjectionDeclaration {
  /** The index of the tier whose space is the ring. */
  readonly ring: number;
  readonly window: WindowDeclaration | undefined;
  /** The name of the parameter that chooses the segment the window is about. */
  readonly focus: string | undefined;
  /** The fields read of each body of the star system around the ring. */
  readonly readings: {
    readonly temperature?: FieldRef | undefined;
    readonly alert?: FieldRef | undefined;
    readonly population?: FieldRef | undefined;
  };
  readonly day: ((segment: number) => number) | undefined;
  readonly climate: ((segment: number) => number) | undefined;
  readonly template: ((segment: number) => number) | undefined;
}

/** Everything `build` needs, collected by the declaring members. */
export interface Declaration {
  readonly id: string;
  readonly options: ModelOptions;
  readonly parameters: Map<string, ParameterSpec>;
  readonly defaults: Map<string, ParameterValue>;
  /** The names of the constants, which no parameter may have. */
  readonly constants: Set<string>;
  /** Every kind of every tier: a kind's name is unique across the tiers, so it names its tier. */
  readonly kinds: Map<string, KindDeclaration>;
  /** The tiers, in order: one unnamed tier for a model of one world. */
  readonly tiers: TierDeclaration[];
  readonly couplings: CouplingDeclaration[];
  /** How the model's ring is drawn, once declared. */
  projection: ProjectionDeclaration | undefined;
  readonly metrics: Map<string, () => number>;
  readonly layers: DeclaredLayer[];
  readonly agentLayers: DeclaredAgentLayer[];
  /** The handle class of each kind, made on first use. */
  readonly handles: Map<string, HandleClass>;
}

/** A range as declared: its ends are not yet evaluated, since they may read parameters. */
export type DeclaredRange = "auto" | readonly [LayerBound, LayerBound];

/** A layer as declared, its range not yet evaluated. */
export type DeclaredLayer = Omit<LayerSpec, "range"> & { readonly range: DeclaredRange };

type AgentColour = AgentLayerSpec["colour"];

/** An agent layer as declared, the ranges of its colour and its size not yet evaluated. */
export type DeclaredAgentLayer = Omit<AgentLayerSpec, "colour" | "size"> & {
  readonly colour:
    | Extract<AgentColour, { readonly by: "class" }>
    | (Omit<Extract<AgentColour, { readonly by: "field" }>, "range"> & {
        readonly range: DeclaredRange;
      });
  readonly size?: { readonly field: string; readonly range: DeclaredRange };
};

/** A change to a mote's pen, as a rule or the setup asks for it. */
export type PenChange =
  | { readonly to: "down" }
  | { readonly to: "up" }
  | { readonly to: "colour"; readonly colour: number }
  | { readonly to: "width"; readonly width: number }
  | { readonly to: "clear" };

/** What a callback may do to the world it runs in; each member refuses what its callback may not do. */
export interface Access {
  readonly tick: () => number;
  readonly rng: () => Rng;
  readonly read: (kind: string, slot: number, field: string) => number;
  readonly write: (kind: string, slot: number, field: string, value: number) => void;
  readonly occupants: (kind: string, cell: number) => readonly number[];
  readonly position: (kind: string, slot: number) => readonly number[];
  /** The living motes of a free kind within a radius of a point of a continuous space, in slot order. */
  readonly near: (kind: string, centre: readonly number[], radius: number) => readonly number[];
  readonly spawn: (kind: string, init: SpawnInit) => void;
  readonly kill: (kind: string, slot: number) => void;
  readonly moveTo: (kind: string, slot: number, point: readonly number[]) => void;
  /** Changes a mote's pen: in a rule only the visited mote's, in the setup any mote's. */
  readonly pen: (kind: string, slot: number, change: PenChange) => void;
  readonly transfer: (field: FieldRef, from: number, to: number, amount: number) => void;
  readonly slots: (kind: string) => readonly number[];
  readonly count: (kind: string) => number;
  readonly total: (kind: string, field: string) => number;
  /** The signals delivered to the visited mote's cell this tick. */
  readonly signals: () => readonly Signal[];
  /** Queues a signal. */
  readonly emit: (signal: Readonly<Signal>) => void;
  /** The links leaving the visited mote's cell on a channel. */
  readonly links: (channel: number) => readonly Link[];
  /** The cells of a kind's tier that are woken for the next tick. */
  readonly woken: (kind: string) => readonly number[];
  /** Adds a focus region to the setup's tier. */
  readonly focus: (id: number, centre: number, radius: number) => void;
  /** Records the tick a cell of a kind's tier was last synchronised at. */
  readonly watermark: (kind: string, cell: number, tick: number) => void;
}

/** A running callback's surroundings: the declaration, the values and space of its world, and what it may do. */
export interface Frame {
  readonly declaration: Declaration;
  /** The world's seed, as an unsigned 32-bit integer. */
  readonly seed: number;
  readonly values: Values;
  /** The space of the tier the callback acts in: a rule's or a setup's own, tier 0's in a metric, the child's in a coupling. */
  readonly space: Space;
  /** The space of each tier, by index: one for a model of one world. */
  readonly tierSpaces: readonly Space[];
  readonly access: Access;
  /** The steps the world's callbacks have done in the setup, tick or metrics reading in progress. */
  readonly work: Work;
  /** The name of the patch kind whose generated field is being computed; present only in a generator. */
  readonly generating?: string;
}

const frames: Frame[] = [];

/**
 * Runs a callback with a frame as the one the model functions act on, and restores the previous one after.
 * @param frame - The frame.
 * @param run - The callback.
 * @returns What the callback returns.
 */
export function inFrame<T>(frame: Readonly<Frame>, run: () => T): T {
  frames.push(frame);
  try {
    return run();
  } finally {
    frames.pop();
  }
}

/**
 * The frame of the running callback.
 * @returns The frame.
 * @throws Error outside a rule, a setup or a metric.
 */
export function current(): Frame {
  const frame = frames.at(-1);
  if (frame === undefined) {
    throw new Error("this is available only in a rule, a setup or a metric of a built world");
  }

  return frame;
}

/**
 * Counts steps of work against the running callback's tick. Outside a rule, a setup and a metric nothing runs a tick, so nothing is counted.
 * @param steps - A non-negative whole number of steps.
 * @throws RangeError when the steps done in the tick pass `TICK_WORK_BUDGET`.
 */
export function spendWork(steps: number): void {
  frames.at(-1)?.work.spend(steps);
}

/**
 * Refuses what the running callback may not do.
 * @param what - What was attempted.
 * @param where - Where it is allowed.
 * @throws Error always.
 */
export function refuse(what: string, where: string): never {
  throw new Error(`${what} is available only ${where}`);
}

const valueFrames: Values[] = [];

/**
 * Runs a callback that reads parameters with some chosen values and no world, as the sizes of a space are read when a world is built.
 * @param values - The chosen values.
 * @param run - The callback.
 * @returns What the callback returns.
 */
export function withValues<T>(values: Values, run: () => T): T {
  valueFrames.push(values);
  try {
    return run();
  } finally {
    valueFrames.pop();
  }
}

/**
 * The values parameters read: those of the running callback's world, or those a space is being built from.
 * @returns The values.
 * @throws Error outside a callback and a build of a space.
 */
export function currentValues(): Values {
  return valueFrames.at(-1) ?? current().values;
}

/**
 * Finds a kind of a declaration.
 * @param declaration - The declaration.
 * @param name - The kind's name.
 * @returns The kind.
 * @throws RangeError for an unknown kind.
 */
export function kindOf(declaration: Readonly<Declaration>, name: string): KindDeclaration {
  const kind = declaration.kinds.get(name);
  if (kind === undefined) {
    throw new RangeError(`${declaration.id} has no kind ${name}`);
  }

  return kind;
}

/**
 * The space a kind's motes are in, which is not the running callback's where the kind lives on another tier: a metric reads every tier's motes, and a coupling its parent's and its child's.
 * @param frame - The running callback's frame.
 * @param kind - The kind.
 * @returns The space of the kind's tier.
 * @throws RangeError when the world has no such tier, a broken invariant of the declaration.
 */
export function spaceOf(frame: Readonly<Frame>, kind: Readonly<KindDeclaration>): Space {
  const space = frame.tierSpaces[kind.tier];
  if (space === undefined) {
    throw new RangeError(`the world has no tier ${String(kind.tier)}`);
  }

  return space;
}

/**
 * Checks a cell index against a space.
 * @param cell - A cell index.
 * @param space - The space, that of the tier the running callback acts in unless given.
 * @returns The same index.
 * @throws RangeError unless it is a whole number from 0 below the number of cells.
 */
export function checkedCell(
  cell: number,
  space: Readonly<Pick<Space, "cellCount">> = current().space,
): number {
  const { cellCount } = space;
  if (!Number.isInteger(cell) || cell < 0 || cell >= cellCount) {
    throw new RangeError(noSuch("the space", CELL, cellCount, cell));
  }

  return cell;
}
