import { engine } from "./engine.ts";
import type { EnginePassHandle, EngineSpecHandle, EngineWorldHandle } from "./engine.ts";
import { assertCellId, drawBelow, rngState } from "./functions.ts";
import type { Rng } from "./functions.ts";
import { spaceHandle, unpackLinks } from "./space.ts";
import type { Cell, Link, Space } from "./space.ts";

const SIGNAL_STRIDE = 9;
const SIGNAL_CHANNEL_OFFSET = 3;
const SIGNAL_KIND_OFFSET = 4;
const SIGNAL_P0_OFFSET = 5;
const SIGNAL_P1_OFFSET = 6;
const SIGNAL_P2_OFFSET = 7;
const SIGNAL_P3_OFFSET = 8;
const FOCUS_STRIDE = 3;

/** The storage type of a field: a 64-bit float, a 32-bit signed integer or an unsigned byte. */
export type FieldType = "f64" | "i32" | "u8";

/** A delayed signal delivered across space links at `deliverTick`. */
export interface Signal {
  readonly deliverTick: number;
  readonly source: Cell;
  readonly target: Cell;
  readonly channel: number;
  readonly kind: number;
  readonly payload: readonly [number, number, number, number];
}

/** An active spatial focus region keeping nearby cells awake for `"active"`-scoped systems. */
export interface FocusRegion {
  readonly id: number;
  readonly center: Cell;
  readonly radius: number;
}

/** Which cells a system visits on each run. */
export type SystemScope =
  { readonly mode: "all" } | { readonly mode: "active"; readonly halo: number };

/** How a field of an anchored kind is generated rather than stored from the start: a pure function of the cell, evaluated lazily one chunk of cells at a time. Generated values are never stored in a snapshot, only the cells behaviours changed since. */
export interface GeneratorSpec {
  /** Selects the generated content; passed to `generate`. */
  readonly seed: number;
  /** The number of consecutive cells realised together. At least 1. */
  readonly chunkSize: number;
  /**
   * The value of the field at a cell. It must be a pure function of its arguments.
   * @param cell - The cell.
   * @param space - The space.
   * @param seed - The generator's seed.
   */
  readonly generate: (cell: number, space: Space, seed: number) => number;
}

/** One typed field of a kind of mote. */
export interface FieldSpec {
  /** Generates the field's values lazily. Only for anchored kinds. */
  readonly generator?: GeneratorSpec;
  /** How the field is stored. */
  readonly type: FieldType;
  /** The value a new mote starts with. */
  readonly initial: number;
  /** Makes the field conserved: only `transfer` moves amounts of it, each a multiple of this quantum (a power of two). */
  readonly quantum?: number;
}

/** A kind of mote: a name and the fields every mote of the kind has. */
export interface KindSpec {
  /** A unique name within the world. */
  readonly name: string;
  /** An anchored kind has exactly one mote per cell, in the slot of its cell; a free kind has any number of motes that move through the space. */
  readonly anchored: boolean;
  /** Chunk size for O(1)-RAM sparse anchored storage; omit for dense anchored or free kinds. */
  readonly chunkSize?: number;
  /** The fields, by name, in declaration order. */
  readonly fields: Readonly<Record<string, FieldSpec>>;
}

/** How a system visits the motes of its kind: `sequential` in an order shuffled each pass, each mote seeing the writes before it; `synchronous` with every mote reading the state from the start of the pass. */
export type UpdateMode = "sequential" | "synchronous";

/** The pen a mote holds. Every mote starts with its pen up, in colour 0 and of width 1. */
export interface Pen {
  /** Whether the mote's moves draw strokes. */
  readonly down: boolean;
  /** The colour, a class of the renderer's categorical palette counted from 0, so the renderer chooses colours that contrast with its background. */
  readonly colour: number;
  /** The width of the line, in the units of the space's coordinates. */
  readonly width: number;
}

/** One straight line of a world's drawing, drawn by a free mote that moved with its pen down. A move across a wrapped axis's seam draws one stroke on each side of it. */
export interface Stroke {
  /** The id of the mote that drew it, which outlives the mote. */
  readonly mote: number;
  /** The tick in which it was drawn. */
  readonly tick: number;
  /** Where it starts: a cell's centre on a lattice, the position itself in a continuous space. */
  readonly start: readonly number[];
  /** Where it ends. */
  readonly end: readonly number[];
  /** The pen's colour when it was drawn. */
  readonly colour: number;
  /** The pen's width when it was drawn. */
  readonly width: number;
}

/** A mote as seen from inside a behaviour. The object is reused for every mote of a pass, so it is valid only for the duration of the call and must not be kept. */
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
   * @param field - The field's name, not a conserved one.
   * @param value - The new value.
   */
  set: (field: string, value: number) => void;
  /**
   * Moves a free mote.
   * @param point - One coordinate per dimension.
   */
  moveTo: (point: readonly number[]) => void;
  /** Removes a free mote. */
  kill: () => void;
  /** The mote's pen. Pen changes take effect at once, in either kind of pass. */
  readonly pen: Pen;
  /** Lowers the mote's pen, so its moves draw strokes. In a synchronous pass a mote's last move of the pass is drawn, from where it was when the pass began. */
  penDown: () => void;
  /** Raises the mote's pen, so its moves draw nothing. */
  penUp: () => void;
  /**
   * Sets the colour of the mote's pen.
   * @param colour - A class of the renderer's categorical palette: a whole number from 0 below 2^32.
   */
  setPenColour: (colour: number) => void;
  /**
   * Sets the width of the mote's pen.
   * @param width - Finite and positive.
   */
  setPenWidth: (width: number) => void;
  /** Removes every stroke the mote has drawn. In a synchronous pass this happens as the pass ends, so the stroke of the mote's move in the same pass stays. */
  clearDrawing: () => void;
}

/** The starting state of a spawned mote. */
export interface SpawnInit {
  /** One coordinate per dimension. */
  readonly position: readonly number[];
  /** Field values that differ from the kind's initial values. */
  readonly fields?: Readonly<Record<string, number>>;
}

/** What a behaviour may use besides its mote. Valid only for the duration of the call. */
export interface Context {
  /** The tick being computed. */
  readonly tick: number;
  /** The world's generator: the only source of randomness a behaviour may use. */
  readonly rng: Rng;
  /** The space the world lives in. */
  readonly space: Space;
  /**
   * Reads a field of any mote of any kind, with the same visibility rule as `Mote.get`.
   * @param kind - The kind's name.
   * @param slot - The mote's slot.
   * @param field - The field's name.
   * @returns The value.
   */
  read: (kind: string, slot: number, field: string) => number;
  /**
   * The living motes of a free kind in a cell.
   * @param kind - A free kind.
   * @param cell - A cell of the space.
   * @returns Their slots in ascending order.
   */
  occupants: (kind: string, cell: number) => readonly number[];
  /**
   * The position of any mote: the centre of its cell for an anchored kind. In a synchronous pass, where a mote of the system's own kind was when the pass began.
   * @param kind - The kind's name.
   * @param slot - The mote's slot.
   * @returns One coordinate per dimension.
   */
  positionOf: (kind: string, slot: number) => readonly number[];
  /**
   * The living motes of a free kind within a radius of a point of a continuous space, boundary included, measured the shorter way round each wrapped axis by exact squared distance. In a synchronous pass, where the motes were when the pass began.
   * @param kind - A free kind.
   * @param centre - A point of the space; it is folded into range as a position is.
   * @param radius - The radius, finite and not negative.
   * @returns Their slots in ascending order, a mote at the centre itself included.
   * @throws RangeError for an anchored kind, a space that is not continuous, a radius that is negative or not finite, or a centre the space cannot hold.
   */
  withinRadius: (kind: string, centre: readonly number[], radius: number) => readonly number[];
  /**
   * Writes a field of any mote at once. Only a sequential pass may do this, and never a conserved field.
   * @param kind - The kind's name.
   * @param slot - The mote's slot.
   * @param field - The field's name.
   * @param value - The new value.
   */
  write: (kind: string, slot: number, field: string, value: number) => void;
  /**
   * Removes a living mote of a free kind. Only a sequential pass may do this.
   * @param kind - A free kind.
   * @param slot - The slot of a living mote.
   */
  kill: (kind: string, slot: number) => void;
  /**
   * Asks to move some of a conserved field of the system's kind between two motes; requests settle together when the pass ends, exactly conserving the total.
   * @param field - A conserved field of the system's kind.
   * @param from - The slot the amount leaves.
   * @param to - The slot the amount arrives at.
   * @param amount - How much is wanted, rounded down to the quantum and scaled down if the source cannot afford all its requests.
   */
  transfer: (field: string, from: number, to: number, amount: number) => void;
  /**
   * Creates a free mote. In a synchronous pass it appears when the pass ends.
   * @param kind - A free kind.
   * @param init - Its position and any field values that differ from the initial ones.
   */
  spawn: (kind: string, init: SpawnInit) => void;
  /** Multi-channel delayed links leaving the visited mote's current cell. */
  links: (channel?: number) => readonly Link[];
  /** Queues a delayed signal for delivery at `signal.deliverTick`. */
  emit: (signal: Readonly<Signal>) => void;
  /** Signals delivered to `cell` on the current tick. */
  signalsAt: (cell: Cell) => readonly Signal[];
  /** Signals delivered to the visited mote's current cell on this tick. */
  signalsHere: () => readonly Signal[];
  /** Marks `cell` awake for active-scoped systems. */
  wake: (cell: Cell) => void;
}

/** A rule applied to every mote of one kind. */
export interface SystemSpec {
  /** A name, for reports. */
  readonly name: string;
  /** The kind whose motes the rule visits. */
  readonly kind: string;
  /** How the motes are visited. */
  readonly mode: UpdateMode;
  /** The system runs on ticks that are a multiple of this. At least 1; defaults to 1. */
  readonly period?: number;
  /** Execution scope (`"all"` cells or `"active"` region + halo). Defaults to `"all"`. */
  readonly scope?: SystemScope;
  /** The rule, applied to one mote. It must take all its randomness from the context. */
  readonly run: (mote: Mote, context: Context) => void;
}

/** Everything that defines a world apart from its evolving state. */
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

/** A running simulation. */
export interface World {
  /** The number of ticks computed so far. */
  readonly tick: number;
  /** Total number of cells in this world's space. */
  readonly cellCount: number;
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
   * @param init - Its position and any non-initial field values, conserved ones included.
   * @returns The new mote's id.
   */
  spawn: (kind: string, init: SpawnInit) => number;
  /**
   * Reads a field of a mote.
   * @param kind - The kind's name.
   * @param slot - The mote's slot.
   * @param field - The field's name.
   * @returns The value.
   */
  read: (kind: string, slot: number, field: string) => number;
  /** Batch-reads `field` across `cells`. */
  readCells: (kind: string, cells: readonly Cell[], field: string) => Float64Array;
  /**
   * The position of a mote.
   * @param kind - The kind's name.
   * @param slot - The mote's slot.
   * @returns One coordinate per dimension.
   */
  positionOf: (kind: string, slot: number) => readonly number[];
  /**
   * The living motes of a free kind in a cell.
   * @param kind - A free kind.
   * @param cell - A cell of the space.
   * @returns Their slots in ascending order.
   */
  occupants: (kind: string, cell: number) => readonly number[];
  /**
   * The living motes of a free kind within a radius of a point of a continuous space, boundary included, measured the shorter way round each wrapped axis by exact squared distance.
   * @param kind - A free kind.
   * @param centre - A point of the space; it is folded into range as a position is.
   * @param radius - The radius, finite and not negative.
   * @returns Their slots in ascending order.
   * @throws RangeError for an anchored kind, a space that is not continuous, a radius that is negative or not finite, or a centre the space cannot hold.
   */
  withinRadius: (kind: string, centre: readonly number[], radius: number) => readonly number[];
  /**
   * The pen of a living mote.
   * @param kind - The kind's name.
   * @param slot - The mote's slot.
   * @returns Its pen.
   * @throws RangeError for an unknown kind or a slot that holds no living mote of it.
   */
  pen: (kind: string, slot: number) => Pen;
  /** Lowers a mote's pen, so its moves draw strokes. */
  penDown: (kind: string, slot: number) => void;
  /** Raises a mote's pen, so its moves draw nothing. */
  penUp: (kind: string, slot: number) => void;
  /** Sets the colour of a mote's pen, a whole number from 0 below 2^32. */
  setPenColour: (kind: string, slot: number, colour: number) => void;
  /** Sets the width of a mote's pen, finite and positive. */
  setPenWidth: (kind: string, slot: number, width: number) => void;
  /** Removes every stroke a mote has drawn, leaving every other mote's. */
  clearDrawing: (kind: string, slot: number) => void;
  /**
   * The drawing: every stroke drawn and not cleared, in the order drawn. A sequential pass draws as its moves are made; a synchronous pass draws as it ends, in ascending order of mote id.
   * @returns The strokes.
   */
  strokes: () => readonly Stroke[];
  /**
   * The slot a living mote occupies.
   * @param kind - The kind's name.
   * @param id - The mote's id.
   * @returns The slot, or `undefined` when no living mote of the kind has the id.
   */
  slotOf: (kind: string, id: number) => number | undefined;
  /**
   * The living motes of a kind.
   * @param kind - The kind's name.
   * @returns Their slots in ascending order: every cell for an anchored kind.
   */
  slots: (kind: string) => readonly number[];
  /**
   * Writes a field of a mote outside any system.
   * @param kind - The kind's name.
   * @param slot - The mote's slot.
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
   * The sum of a field over the living motes of a kind, added in slot order.
   * @param kind - The kind's name.
   * @param field - The field's name.
   * @returns The sum.
   */
  total: (kind: string, field: string) => number;
  /** Registers or updates a focus region around `center` with hop `radius`. */
  addFocus: (id: number, center: Cell, radius: number) => void;
  /** Removes focus region `id`. */
  removeFocus: (id: number) => boolean;
  /** Currently registered focus regions. */
  focusRegions: () => readonly FocusRegion[];
  /** Marks `cell` awake for the next tick. */
  wakeCell: (cell: Cell) => void;
  /** Currently woken cells. */
  wokenCells: () => readonly Cell[];
  /** Queues a delayed signal into the world queue. */
  emit: (signal: Readonly<Signal>) => void;
  /** Total signals queued across future ticks. */
  pendingSignalCount: () => number;
  /** Currently queued delayed signals. */
  pendingSignals: () => readonly Signal[];
  /** Cells currently materialised in sparse anchored `kind`. */
  materialisedCells: (kind: string) => readonly Cell[];
  /** Number of allocated sparse chunks in `kind`. */
  materialisedChunkCount: (kind: string) => number;
  /** Prunes unchanged baseline chunks from sparse anchored `kind`. */
  compactKind: (kind: string) => number;
  /** Sum of `field` across materialised cells of `kind`. */
  materialisedTotal: (kind: string, field: string) => number;
  /** Non-default `[cell, value]` entries for `field` of `kind`. */
  editedCells: (kind: string, field: string) => readonly (readonly [Cell, number])[];
  /**
   * Replaces the whole evolving state with a snapshot of the same specification.
   * @param bytes - The bytes of `serialise`.
   */
  load: (bytes: Uint8Array) => void;
  /**
   * The state as bytes, from which `restoreWorld` continues the identical run.
   * @returns The bytes.
   */
  serialise: () => Uint8Array;
}

/** Packs and validates a {@link Signal} for WASM boundary calls. */
export interface PackedSignalArgs {
  readonly header: Float64Array;
  readonly meta: Uint16Array;
  readonly payload: Float64Array;
}

export function packSignalArgs(signal: Readonly<Signal>): PackedSignalArgs {
  return {
    header: Float64Array.of(
      assertCellId(signal.deliverTick, "deliverTick"),
      assertCellId(signal.source, "source"),
      assertCellId(signal.target, "target"),
    ),
    meta: Uint16Array.of(signal.channel, signal.kind),
    payload: Float64Array.from(signal.payload),
  };
}

export function unpackSignals(packed: Readonly<Float64Array>): Signal[] {
  const signals: Signal[] = [];
  for (let i = 0; i < packed.length; i += SIGNAL_STRIDE) {
    const deliverTick = packed[i];
    const source = packed[i + 1];
    const target = packed[i + 2];
    const channel = packed[i + SIGNAL_CHANNEL_OFFSET];
    const kind = packed[i + SIGNAL_KIND_OFFSET];
    const p0 = packed[i + SIGNAL_P0_OFFSET];
    const p1 = packed[i + SIGNAL_P1_OFFSET];
    const p2 = packed[i + SIGNAL_P2_OFFSET];
    const p3 = packed[i + SIGNAL_P3_OFFSET];
    if (
      deliverTick === undefined ||
      source === undefined ||
      target === undefined ||
      channel === undefined ||
      kind === undefined ||
      p0 === undefined ||
      p1 === undefined ||
      p2 === undefined ||
      p3 === undefined
    ) {
      throw new RangeError("truncated signal record returned from engine");
    }
    signals.push({
      channel,
      deliverTick,
      kind,
      payload: [p0, p1, p2, p3],
      source,
      target,
    });
  }

  return signals;
}

function unpackFocusRegions(packed: Readonly<Float64Array>): FocusRegion[] {
  const regions: FocusRegion[] = [];
  for (let i = 0; i < packed.length; i += FOCUS_STRIDE) {
    const id = packed[i];
    const center = packed[i + 1];
    const radius = packed[i + 2];
    if (id === undefined || center === undefined || radius === undefined) {
      throw new RangeError("truncated focus region record returned from engine");
    }
    regions.push({ center, id, radius });
  }

  return regions;
}

/** The numbers that lead each packed stroke: its mote, tick, colour and width. */
const STROKE_HEAD = 4;

/**
 * A pen as the engine packs it.
 * @param packed - `[down, colour, width]`, `down` 1 or 0.
 * @returns The pen.
 * @throws RangeError for a truncated record.
 */
export function unpackPen(packed: Readonly<Float64Array>): Pen {
  const [down, colour, width] = packed;
  if (down === undefined || colour === undefined || width === undefined) {
    throw new RangeError("truncated pen record returned from engine");
  }

  return { colour, down: down === 1, width };
}

/**
 * The strokes of a drawing as the engine packs them.
 * @param packed - Each stroke's mote, tick, colour and width followed by its start and end.
 * @param dimensions - The coordinates of a point of the space.
 * @returns The strokes.
 * @throws RangeError for a truncated record.
 */
export function unpackStrokes(packed: Readonly<Float64Array>, dimensions: number): Stroke[] {
  const stride = STROKE_HEAD + 2 * dimensions;
  const strokes: Stroke[] = [];
  for (let at = 0; at < packed.length; at += stride) {
    const [mote, tick, colour, width] = packed.subarray(at, at + STROKE_HEAD);
    if (
      mote === undefined ||
      tick === undefined ||
      colour === undefined ||
      width === undefined ||
      at + stride > packed.length
    ) {
      throw new RangeError("truncated stroke record returned from engine");
    }
    const ends = at + STROKE_HEAD + dimensions;
    strokes.push({
      colour,
      end: Array.from(packed.subarray(ends, ends + dimensions)),
      mote,
      start: Array.from(packed.subarray(at + STROKE_HEAD, ends)),
      tick,
      width,
    });
  }

  return strokes;
}

function unpackEditedCells(packed: Readonly<Float64Array>): (readonly [Cell, number])[] {
  const entries: (readonly [Cell, number])[] = [];
  for (let i = 0; i < packed.length; i += 2) {
    const cell = packed[i];
    const value = packed[i + 1];
    if (cell === undefined || value === undefined) {
      throw new RangeError("truncated edited cell record returned from engine");
    }
    entries.push([cell, value]);
  }

  return entries;
}

/** A kind of the specification: its index and its fields' columns (their indices among every field of the specification), so the hot path names them by number. */
interface KindColumns {
  readonly index: number;
  readonly columns: ReadonlyMap<string, number>;
}

/** The world a behaviour's mote and context belong to: its kinds, and the pass its behaviours act through once the engine has created it. */
export class Binding {
  readonly kinds = new Map<string, KindColumns>();

  #pass: EnginePassHandle | undefined;

  /**
   * The pass the world's behaviours act through.
   * @returns The engine's pass.
   * @throws Error before the world exists, which no behaviour can observe.
   */
  get pass(): EnginePassHandle {
    if (this.#pass === undefined) {
      throw new Error("the world is not created yet");
    }

    return this.#pass;
  }

  /**
   * Binds the world the engine created.
   * @param pass - Its pass.
   */
  bind(pass: Readonly<EnginePassHandle>): void {
    this.#pass = pass;
  }

  /**
   * A kind of the specification.
   * @param kind - Its name.
   * @returns Its index and columns.
   * @throws RangeError for an unknown kind, with the engine's message.
   */
  kind(kind: string): KindColumns {
    const found = this.kinds.get(kind);
    if (found === undefined) {
      throw new RangeError(`unknown kind ${kind}`);
    }

    return found;
  }

  /**
   * The column of a field of a kind.
   * @param kind - The kind's name.
   * @param field - The field's name.
   * @returns The column.
   * @throws RangeError for an unknown kind or field, with the engine's message.
   */
  column(kind: string, field: string): number {
    const found = this.kind(kind).columns.get(field);
    if (found === undefined) {
      throw new RangeError(`${kind} has no field ${field}`);
    }

    return found;
  }
}

/** The message for a mote used outside its call. */
const STALE_MOTE = "a mote is valid only during the behaviour call it was passed to";

/** The mote object of one system: reused for every mote the system visits, its slot set before each call and cleared after, so a mote kept past its call is refused. */
class SystemMote implements Mote {
  readonly #binding: Binding;

  readonly #kind: string;

  #slot: number | undefined;

  /**
   * A mote object for the motes of one kind.
   * @param binding - The world.
   * @param kind - The kind the system visits.
   */
  constructor(binding: Binding, kind: string) {
    this.#binding = binding;
    this.#kind = kind;
  }

  get slot(): number {
    if (this.#slot === undefined) {
      throw new Error(STALE_MOTE);
    }

    return this.#slot;
  }

  get id(): number {
    return this.#pass().id();
  }

  get cell(): number | undefined {
    return this.#pass().cell();
  }

  get position(): readonly number[] {
    return Array.from(this.#pass().position());
  }

  /**
   * Makes the object stand for the mote in a slot.
   * @param slot - The slot being visited, or `undefined` when the call has returned.
   */
  visit(slot: number | undefined): void {
    this.#slot = slot;
  }

  get(field: string): number {
    return this.#pass().get(this.#binding.column(this.#kind, field));
  }

  set(field: string, value: number): void {
    this.#pass().set(this.#binding.column(this.#kind, field), value);
  }

  moveTo(point: readonly number[]): void {
    this.#pass().moveTo(Float64Array.from(point));
  }

  kill(): void {
    this.#pass().kill();
  }

  get pen(): Pen {
    return unpackPen(this.#pass().pen());
  }

  penDown(): void {
    this.#pass().penDown();
  }

  penUp(): void {
    this.#pass().penUp();
  }

  setPenColour(colour: number): void {
    this.#pass().setPenColour(colour);
  }

  setPenWidth(width: number): void {
    this.#pass().setPenWidth(width);
  }

  clearDrawing(): void {
    this.#pass().clearDrawing();
  }

  /**
   * The world's pass, checking the object is in use.
   * @returns The pass.
   */
  #pass(): EnginePassHandle {
    if (this.#slot === undefined) {
      throw new Error(STALE_MOTE);
    }

    return this.#binding.pass;
  }
}

/**
 * The generator a behaviour sees, drawing from the world's stream.
 * @param binding - The world.
 * @returns The generator.
 */
function passRng(binding: Binding): Rng {
  return {
    nextFloat: () => binding.pass.nextFloat(),
    nextInt: (bound) => drawBelow(binding.pass, bound),
    nextU32: () => binding.pass.nextU32(),
    state: () => rngState(binding.pass.rngState()),
  };
}

/**
 * The context of one system.
 * @param binding - The world.
 * @param space - The world's space.
 * @param kind - The kind the system visits, whose fields `transfer` names.
 * @returns The context.
 */
function systemContext(binding: Binding, space: Space, kind: string): Context {
  return {
    emit: (signal) => {
      const packed = packSignalArgs(signal);
      binding.pass.emit(packed.header, packed.meta, packed.payload);
    },
    kill: (target, slot) => {
      binding.pass.killMote(binding.kind(target).index, assertCellId(slot, "slot"));
    },
    links: (channel) => unpackLinks(binding.pass.links(channel ?? null)),
    occupants: (target, cell) =>
      Array.from(binding.pass.occupants(binding.kind(target).index, assertCellId(cell, "cell"))),
    positionOf: (target, slot) =>
      Array.from(binding.pass.positionOf(binding.kind(target).index, assertCellId(slot, "slot"))),
    read: (target, slot, field) =>
      binding.pass.read(binding.column(target, field), assertCellId(slot, "slot")),
    rng: passRng(binding),
    signalsAt: (cell) => unpackSignals(binding.pass.signalsAt(assertCellId(cell, "cell"))),
    signalsHere: () => unpackSignals(binding.pass.signalsHere()),
    space,
    spawn: (target, init) => {
      const entries = Object.entries(init.fields ?? {});
      binding.pass.spawn(
        binding.kind(target).index,
        Float64Array.from(init.position),
        Uint32Array.from(entries, ([field]) => binding.column(target, field)),
        Float64Array.from(entries, ([, value]) => value),
      );
    },
    get tick(): number {
      return binding.pass.tick();
    },
    transfer: (field, from, to, amount) => {
      binding.pass.transfer(
        binding.column(kind, field),
        assertCellId(from, "from"),
        assertCellId(to, "to"),
        amount,
      );
    },
    wake: (cell) => {
      binding.pass.wake(assertCellId(cell, "cell"));
    },
    withinRadius: (target, centre, radius) =>
      Array.from(
        binding.pass.withinRadius(binding.kind(target).index, Float64Array.from(centre), radius),
      ),
    write: (target, slot, field, value) => {
      binding.pass.write(binding.column(target, field), assertCellId(slot, "slot"), value);
    },
  };
}

/**
 * The engine's specification of a world, with each system calling its behaviour through a reused mote and context.
 * @param spec - The world's specification.
 * @param binding - The world the behaviours belong to, bound once the engine has created it.
 * @returns The engine's specification.
 */
export function buildEngineSpec(spec: Readonly<WorldSpec>, binding: Binding): EngineSpecHandle {
  const built = new (engine().EngineSpec)(spaceHandle(spec.space), spec.seed);
  for (const kind of spec.kinds) {
    if (!kind.anchored && kind.chunkSize !== undefined) {
      throw new RangeError(`free kind ${kind.name} cannot use sparse chunk storage`);
    }
    const chunkSize =
      kind.chunkSize === undefined ? null : assertCellId(kind.chunkSize, "chunkSize");
    const index = built.addKind(kind.name, kind.anchored, chunkSize);
    const columns = new Map<string, number>();
    for (const [name, field] of Object.entries(kind.fields)) {
      const column = built.addField(index, name, field.type, field.initial);
      columns.set(name, column);
      if (field.quantum !== undefined) {
        built.conserve(column, field.quantum);
      }

      const { generator } = field;
      if (generator !== undefined) {
        built.generate(
          column,
          generator.seed,
          assertCellId(generator.chunkSize, "chunkSize"),
          (cell, seed) => generator.generate(cell, spec.space, seed),
        );
      }
    }

    binding.kinds.set(kind.name, { columns, index });
  }

  for (const system of spec.systems) {
    const mote = new SystemMote(binding, system.kind);
    const context = systemContext(binding, spec.space, system.kind);
    const { run } = system;
    const index = built.addSystem(system.name, system.kind, system.mode, (slot) => {
      mote.visit(slot);
      try {
        run(mote, context);
      } finally {
        mote.visit(undefined);
      }
    });
    if (system.period !== undefined) {
      built.every(index, system.period);
    }
    if (system.scope !== undefined) {
      if (system.scope.mode === "active") {
        built.setScope(index, "active", system.scope.halo);
      } else {
        built.setScope(index, "all", 0);
      }
    }
  }

  return built;
}

/**
 * Wraps the engine's world.
 * @param handle - The engine's world.
 * @param binding - Its kinds and columns.
 * @param dimensions - The coordinates of a point of its space.
 * @returns The world.
 */
function wrapWorld(
  handle: Readonly<EngineWorldHandle>,
  binding: Binding,
  dimensions: number,
): World {
  return {
    addFocus: (id, center, radius) => {
      handle.addFocus(id, assertCellId(center, "center"), radius);
    },
    get cellCount(): number {
      return handle.cellCount;
    },
    compactKind: (kind) => handle.compactKind(kind),
    clearDrawing: (kind, slot) => {
      handle.clearDrawing(kind, assertCellId(slot, "slot"));
    },
    count: (kind) => handle.count(kind),
    editedCells: (kind, field) => unpackEditedCells(handle.editedCells(kind, field)),
    emit: (signal) => {
      const packed = packSignalArgs(signal);
      handle.emit(packed.header, packed.meta, packed.payload);
    },
    focusRegions: () => unpackFocusRegions(handle.focusRegions()),
    load: (bytes) => {
      handle.load(bytes);
    },
    materialisedCells: (kind) => Array.from(handle.materialisedCells(kind)),
    materialisedChunkCount: (kind) => handle.materialisedChunkCount(kind),
    materialisedTotal: (kind, field) => handle.materialisedTotal(kind, field),
    occupants: (kind, cell) => Array.from(handle.occupants(kind, assertCellId(cell, "cell"))),
    pen: (kind, slot) => unpackPen(handle.pen(kind, assertCellId(slot, "slot"))),
    penDown: (kind, slot) => {
      handle.penDown(kind, assertCellId(slot, "slot"));
    },
    penUp: (kind, slot) => {
      handle.penUp(kind, assertCellId(slot, "slot"));
    },
    pendingSignalCount: () => handle.pendingSignalCount(),
    pendingSignals: () => unpackSignals(handle.pendingSignals()),
    positionOf: (kind, slot) => Array.from(handle.positionOf(kind, assertCellId(slot, "slot"))),
    read: (kind, slot, field) => handle.read(kind, assertCellId(slot, "slot"), field),
    readCells: (kind, cells, field) =>
      handle.readCells(
        kind,
        Float64Array.from(cells, (cell) => assertCellId(cell, "cell")),
        field,
      ),
    removeFocus: (id) => handle.removeFocus(id),
    run: (ticks) => {
      handle.run(ticks);
    },
    serialise: () => handle.serialise(),
    setPenColour: (kind, slot, colour) => {
      handle.setPenColour(kind, assertCellId(slot, "slot"), colour);
    },
    setPenWidth: (kind, slot, width) => {
      handle.setPenWidth(kind, assertCellId(slot, "slot"), width);
    },
    slotOf: (kind, id) => handle.slotOf(kind, id),
    slots: (kind) => Array.from(handle.slots(kind)),
    spawn: (kind, init) => {
      const entries = Object.entries(init.fields ?? {});

      return handle.spawn(
        binding.kind(kind).index,
        Float64Array.from(init.position),
        Uint32Array.from(entries, ([field]) => binding.column(kind, field)),
        Float64Array.from(entries, ([, value]) => value),
      );
    },
    step: () => {
      handle.step();
    },
    strokes: () => unpackStrokes(handle.strokes(), dimensions),
    get tick(): number {
      return handle.tick;
    },
    total: (kind, field) => handle.total(kind, field),
    wakeCell: (cell) => {
      handle.wakeCell(assertCellId(cell, "cell"));
    },
    withinRadius: (kind, centre, radius) =>
      Array.from(handle.withinRadius(kind, Float64Array.from(centre), radius)),
    wokenCells: () => Array.from(handle.wokenCells()),
    write: (kind, slot, field, value) => {
      handle.write(kind, assertCellId(slot, "slot"), field, value);
    },
  };
}

/**
 * Builds a world, or restores one from a snapshot.
 * @param spec - The world's specification.
 * @param snapshot - The bytes of `serialise`, or `undefined` for a world at tick 0.
 * @returns The world.
 */
function build(spec: WorldSpec, snapshot: Uint8Array | undefined): World {
  const binding = new Binding();
  const built = buildEngineSpec(spec, binding);
  const handle =
    snapshot === undefined
      ? engine().EngineWorld.create(built)
      : engine().EngineWorld.restore(built, snapshot);
  binding.bind(handle.pass);

  return wrapWorld(handle, binding, spec.space.dimensions);
}

/**
 * Creates a world at tick 0: one store per kind, a generator from the seed, and the anchored motes of every cell.
 * @param spec - The world's specification.
 * @returns The world.
 * @throws RangeError when the specification is inconsistent.
 */
export function createWorld(spec: WorldSpec): World {
  return build(spec, undefined);
}

/**
 * Rebuilds a world from the bytes of `serialise`, to continue exactly as the original would have.
 * @param spec - The specification the snapshot was taken from.
 * @param bytes - The snapshot.
 * @returns The world.
 * @throws RangeError when the bytes are not a snapshot of this specification.
 */
export function restoreWorld(spec: WorldSpec, bytes: Uint8Array): World {
  return build(spec, bytes);
}
