import type { KindSpec } from "./kind.ts";
import type { Rng } from "./rng.ts";
import type { Space } from "./topology.ts";

/**
 * How a system visits the motes of its kind.
 *
 * `sequential`: motes act one after another in an order shuffled from the world's generator each pass, and each sees the writes of those before it. `synchronous`: every mote reads the values as they were when the pass began and its writes take effect together when it ends, so the result does not depend on the order of visit.
 */
export type UpdateMode = "sequential" | "synchronous";

/**
 * A mote as seen from inside a behaviour. The object is reused for every mote of a pass, so it is valid only for the duration of the call and must not be kept.
 */
export interface Mote {
  /** The mote's id, unique in the world and never reused. */
  readonly id: number;
  /** The mote's slot in its kind's storage: the cell for an anchored kind. */
  readonly slot: number;
  /** The cell the mote is in, or `undefined` when a free mote has left a bounded space. */
  readonly cell: number | undefined;
  /** The mote's position: the centre of its cell for an anchored kind. */
  readonly position: readonly number[];
  /**
   * Reads a field. In a synchronous pass this is the value from the start of the pass.
   * @param field - The field's name.
   * @returns The value.
   */
  get: (field: string) => number;
  /**
   * Writes a field of this mote. In a synchronous pass the value takes effect when the pass ends.
   * @param field - The field's name.
   * @param value - The new value. Conserved fields cannot be written, only transferred.
   */
  set: (field: string, value: number) => void;
  /**
   * Moves a free mote.
   * @param point - One coordinate per dimension.
   */
  moveTo: (point: readonly number[]) => void;
  /** Removes a free mote. It is skipped for the rest of a sequential pass and removed when a synchronous pass ends. */
  kill: () => void;
}

/**
 * The starting state of a spawned mote.
 */
export interface SpawnInit {
  /** One coordinate per dimension. */
  readonly position: readonly number[];
  /** Field values that differ from the kind's initial values. */
  readonly fields?: Readonly<Record<string, number>>;
}

/**
 * What a behaviour may use besides its mote.
 */
export interface Context {
  /** The tick being computed. */
  readonly tick: number;
  /** The world's generator: the only source of randomness a behaviour may use. */
  readonly rng: Rng;
  /** The space the world lives in. */
  readonly space: Space;
  /**
   * Reads a field of any mote of any kind, with the same visibility rule as `Mote.get` for the system's own kind.
   * @param kind - The kind's name.
   * @param slot - The mote's slot.
   * @param field - The field's name.
   * @returns The value.
   */
  read: (kind: string, slot: number, field: string) => number;
  /**
   * The living motes of a free kind that are in a cell. In a synchronous pass this is where they were when the pass began.
   * @param kind - A free kind.
   * @param cell - A cell of the space.
   * @returns Their slots in ascending order.
   */
  occupants: (kind: string, cell: number) => readonly number[];
  /**
   * Writes a field of any mote of any kind, taking effect at once, as an agent changing the patch it stands on or a builder raising a wall. Only a sequential pass may do this: a synchronous pass must give the same result whatever order its motes are visited in, which writes into other motes would break.
   * @param kind - The kind's name.
   * @param slot - The mote's slot.
   * @param field - The field's name, not a conserved one (those move only by `transfer`).
   * @param value - The new value.
   * @throws RangeError in a synchronous pass or for a conserved field.
   */
  write: (kind: string, slot: number, field: string, value: number) => void;
  /**
   * Removes a living mote of a free kind, whichever kind the system visits. It is skipped for the rest of the pass. Only a sequential pass may do this, for the reason `write` gives.
   * @param kind - A free kind.
   * @param slot - The slot of a living mote.
   * @throws RangeError in a synchronous pass, for an anchored kind or for a dead slot.
   */
  kill: (kind: string, slot: number) => void;
  /**
   * Asks to move some of a conserved field from one mote to another of the system's kind. Requests are settled together when the pass ends, exactly conserving the total.
   * @param field - A conserved field of the system's kind.
   * @param from - The slot the amount leaves.
   * @param to - The slot the amount arrives at.
   * @param amount - How much is wanted. It is rounded down to the field's quantum and scaled down if the source cannot afford all its requests.
   */
  transfer: (field: string, from: number, to: number, amount: number) => void;
  /**
   * Creates a free mote. It first acts on the next tick. In a synchronous pass it appears when the pass ends.
   * @param kind - A free kind.
   * @param init - Its position and any field values that differ from the initial ones.
   */
  spawn: (kind: string, init: SpawnInit) => void;
}

/**
 * A rule applied to every mote of one kind.
 */
export interface SystemSpec {
  /** A name, for reports. */
  readonly name: string;
  /** The kind whose motes the rule visits. */
  readonly kind: string;
  /** How the motes are visited. */
  readonly mode: UpdateMode;
  /** The system runs on ticks that are a multiple of this. At least 1; defaults to 1. */
  readonly period?: number;
  /** The rule, applied to one mote. It must take all its randomness from the context. */
  readonly run: (mote: Mote, context: Context) => void;
}

/**
 * Everything that defines a world apart from its evolving state.
 */
export interface WorldSpec {
  /** The space. */
  readonly space: Space;
  /** The seed of the world's generator. */
  readonly seed: number;
  /** The kinds of mote. */
  readonly kinds: readonly KindSpec[];
  /** The systems, applied in this order within a tick. */
  readonly systems: readonly SystemSpec[];
}

/**
 * A running simulation.
 */
export interface World {
  /** The number of ticks computed so far. */
  readonly tick: number;
  /** Computes one tick. */
  step: () => void;
  /**
   * Computes several ticks.
   * @param ticks - How many.
   */
  run: (ticks: number) => void;
  /**
   * Creates a free mote outside any system.
   * @param kind - A free kind.
   * @param init - Its position and any non-initial field values.
   * @returns The new mote's id.
   */
  spawn: (kind: string, init: SpawnInit) => number;
  /**
   * Reads a field of a mote.
   * @param kind - The kind's name.
   * @param slot - The mote's slot (the cell for an anchored kind).
   * @param field - The field's name.
   * @returns The value.
   */
  read: (kind: string, slot: number, field: string) => number;
  /**
   * The position of a mote: the centre of its cell for an anchored kind.
   * @param kind - The kind's name.
   * @param slot - The mote's slot.
   * @returns One coordinate per dimension.
   */
  positionOf: (kind: string, slot: number) => readonly number[];
  /**
   * The living motes of a free kind that are in a cell.
   * @param kind - A free kind.
   * @param cell - A cell of the space.
   * @returns Their slots in ascending order.
   */
  occupants: (kind: string, cell: number) => readonly number[];
  /**
   * The slot a living mote occupies.
   * @param kind - The kind's name.
   * @param id - The mote's id.
   * @returns The slot, or `undefined` when no living mote of the kind has the id.
   */
  slotOf: (kind: string, id: number) => number | undefined;
  /**
   * Writes a field of a mote outside any system, for initialising a world.
   * @param kind - The kind's name.
   * @param slot - The mote's slot (the cell for an anchored kind).
   * @param field - The field's name.
   * @param value - The new value.
   */
  write: (kind: string, slot: number, field: string, value: number) => void;
  /**
   * The number of living motes of a kind.
   * @param kind - The kind's name.
   * @returns The count.
   */
  count: (kind: string) => number;
  /**
   * The sum of a field over the living motes of a kind, added in slot order so the result is reproducible.
   * @param kind - The kind's name.
   * @param field - The field's name.
   * @returns The sum.
   */
  total: (kind: string, field: string) => number;
  /**
   * Replaces the whole evolving state, tick and generator included, with a snapshot of the same specification, so the world continues exactly as the snapshotted one would have. Anything built over this world (a model's metrics, say) stays bound to it.
   * @param bytes - The bytes of `serialise`, taken from a world of the same specification.
   * @throws RangeError when the bytes are not a snapshot of this specification.
   */
  load: (bytes: Uint8Array) => void;
  /**
   * The state as bytes: restoring them with the same specification and running on gives exactly the run that would have continued.
   * @returns The bytes.
   */
  serialise: () => Uint8Array;
}
