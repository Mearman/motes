import { createColumn, resizeColumn } from "./kind.ts";
import type { Column, GeneratorSpec, KindSpec } from "./kind.ts";
import type { Space } from "./topology.ts";

const INITIAL_CAPACITY = 16;

/**
 * A binary min-heap of integers.
 */
export class MinHeap {
  private readonly items: number[] = [];

  /** The number of values held. */
  public get size(): number {
    return this.items.length;
  }

  /**
   * Adds a value.
   * @param value - The value to add.
   */
  public push(value: number): void {
    this.items.push(value);
    let index = this.items.length - 1;
    while (index > 0) {
      const parent = Math.floor((index - 1) / 2);
      const parentValue = this.items[parent];
      if (parentValue === undefined || parentValue <= value) {
        break;
      }
      this.items[index] = parentValue;
      this.items[parent] = value;
      index = parent;
    }
  }

  /**
   * Removes and returns the smallest value.
   * @returns The smallest value, or `undefined` when the heap is empty.
   */
  public pop(): number | undefined {
    const top = this.items[0];
    const last = this.items.pop();
    if (last === undefined || top === undefined || this.items.length === 0) {
      return top;
    }
    this.items[0] = last;
    let index = 0;
    for (;;) {
      const left = 2 * index + 1;
      const right = left + 1;
      let smallest = index;
      if (
        left < this.items.length &&
        (this.items[left] ?? Infinity) < (this.items[smallest] ?? Infinity)
      ) {
        smallest = left;
      }
      if (
        right < this.items.length &&
        (this.items[right] ?? Infinity) < (this.items[smallest] ?? Infinity)
      ) {
        smallest = right;
      }
      if (smallest === index) {
        return top;
      }
      const moved = this.items[smallest] ?? 0;
      this.items[smallest] = this.items[index] ?? 0;
      this.items[index] = moved;
      index = smallest;
    }
  }

  /** Removes every value. */
  public clear(): void {
    this.items.length = 0;
  }
}

/**
 * The lazily realised state of one generated field.
 */
export interface GeneratedState {
  readonly spec: GeneratorSpec;
  /** One flag per chunk: whether its cells have been filled from the generator. */
  readonly realised: Uint8Array;
}

/**
 * The storage of every mote of one kind, as one typed array per field (structure of arrays), so the layout can be shared with a worker or a GPU buffer without conversion.
 *
 * A mote lives in a slot. An anchored kind has one slot per cell, slot equal to cell, created with the store. A free kind allocates the lowest dead slot, or a new one beyond `highWater`, so the layout is a function of which slots are dead and not of the order they died in; that is what lets a snapshot restore the identical layout.
 */
export class KindStore {
  /** The kind this store holds. */
  public readonly spec: KindSpec;

  /** The field names in declaration order, the order fields are serialised in. */
  public readonly fieldNames: readonly string[];

  /** The number of coordinates a free mote's position has; zero for an anchored kind, whose positions are cell centres. */
  public readonly dimensions: number;

  /** One column per field. */
  public columns = new Map<string, Column>();

  /** The id of each slot. */
  public ids: Float64Array;

  /** Whether each slot holds a living mote. */
  public alive: Uint8Array;

  /** `dimensions` coordinates per slot. */
  public positions: Float64Array;

  /** Slots at or beyond this have never been used. */
  public highWater: number;

  /** The number of slots the arrays hold. */
  public capacity: number;

  /** The dead slots below `highWater`. */
  public readonly free = new MinHeap();

  /** The slot of each living mote, by id. */
  public readonly slotOfId = new Map<number, number>();

  /** The number of living motes. */
  public liveCount: number;

  /** The cell each slot's mote is in, or -1 when it is dead, anchored or outside a bounded space. Kept in step by `indexSlot`, `unindexSlot` and `rebuildIndex`. */
  public cellOfSlot: Int32Array;

  private readonly buckets = new Map<number, number[]>();

  /** The generated fields, by name. */
  public readonly generated = new Map<string, GeneratedState>();

  private readonly space: Space;

  /**
   * Creates the storage of a kind.
   * @param spec - The kind.
   * @param space - The space, whose cell count is the number of motes of an anchored kind and whose dimension is that of a free kind's positions.
   */
  public constructor(spec: KindSpec, space: Space) {
    const cellCount = space.cellCount;
    const dimensions = space.dimensions;
    this.space = space;
    this.spec = spec;
    this.capacity = spec.anchored ? cellCount : INITIAL_CAPACITY;
    this.fieldNames = Object.keys(spec.fields);
    for (const name of this.fieldNames) {
      this.columns.set(
        name,
        createColumn(this.fieldOf(name).type, this.capacity, this.fieldOf(name).initial),
      );
    }
    this.dimensions = spec.anchored ? 0 : dimensions;
    this.alive = new Uint8Array(this.capacity).fill(spec.anchored ? 1 : 0);
    this.highWater = spec.anchored ? cellCount : 0;
    this.ids = new Float64Array(this.capacity);
    this.liveCount = spec.anchored ? cellCount : 0;
    this.positions = new Float64Array(this.capacity * this.dimensions);
    this.cellOfSlot = new Int32Array(this.capacity).fill(-1);
    for (const name of this.fieldNames) {
      const generator = this.fieldOf(name).generator;
      if (generator !== undefined) {
        this.generated.set(name, {
          realised: new Uint8Array(Math.ceil(cellCount / generator.chunkSize)),
          spec: generator,
        });
      }
    }
  }

  /**
   * The value a generated field has at a cell before any behaviour changes it, rounded to the field's quantum when it is conserved.
   * @param field - A generated field.
   * @param cell - The cell.
   * @returns The generated value.
   */
  public generatedValue(field: string, cell: number): number {
    const state = this.generated.get(field);
    if (state === undefined) {
      throw new RangeError(`${this.spec.name}.${field} is not generated`);
    }
    const value = state.spec.generate(cell, this.space, state.spec.seed);
    const quantum = this.fieldOf(field).quantum;

    return quantum === undefined ? value : Math.round(value / quantum) * quantum;
  }

  /**
   * Fills a chunk of a generated field from its generator, if it has not been filled yet.
   * @param field - A generated field.
   * @param chunk - The chunk index.
   */
  public realiseChunk(field: string, chunk: number): void {
    const state = this.generated.get(field);
    if (state === undefined || state.realised[chunk] === 1) {
      return;
    }
    const column = this.columnOf(field);
    const first = chunk * state.spec.chunkSize;
    const last = Math.min(first + state.spec.chunkSize, this.highWater);
    for (let cell = first; cell < last; cell++) {
      column[cell] = this.generatedValue(field, cell);
    }
    state.realised[chunk] = 1;
  }

  /**
   * Fills every chunk of every generated field.
   */
  public realiseAll(): void {
    for (const [field, state] of this.generated) {
      for (let chunk = 0; chunk < state.realised.length; chunk++) {
        this.realiseChunk(field, chunk);
      }
    }
  }

  /**
   * Reads a field of a mote, realising its chunk first when the field is generated.
   * @param field - The field's name.
   * @param slot - The mote's slot.
   * @returns The value.
   */
  public read(field: string, slot: number): number {
    const state = this.generated.get(field);
    if (state !== undefined) {
      this.realiseChunk(field, Math.floor(slot / state.spec.chunkSize));
    }

    return this.columnOf(field)[slot] ?? 0;
  }

  /**
   * Writes a field of a mote, realising its chunk first when the field is generated so the write is kept as an edit of the generated value.
   * @param field - The field's name.
   * @param slot - The mote's slot.
   * @param value - The new value.
   */
  public write(field: string, slot: number, value: number): void {
    const state = this.generated.get(field);
    if (state !== undefined) {
      this.realiseChunk(field, Math.floor(slot / state.spec.chunkSize));
    }
    this.columnOf(field)[slot] = value;
  }

  /**
   * The specification of a field.
   * @param name - The field's name.
   * @returns The field's specification.
   * @throws RangeError when the kind has no such field.
   */
  public fieldOf(name: string): KindSpec["fields"][string] & object {
    const field = this.spec.fields[name];
    if (field === undefined) {
      throw new RangeError(`${this.spec.name} has no field ${name}`);
    }

    return field;
  }

  /**
   * The column of a field.
   * @param name - The field's name.
   * @returns The column.
   * @throws RangeError when the kind has no such field.
   */
  public columnOf(name: string): Column {
    const column = this.columns.get(name);
    if (column === undefined) {
      throw new RangeError(`${this.spec.name} has no field ${name}`);
    }

    return column;
  }

  /**
   * Makes room for at least `minimum` slots by doubling.
   * @param minimum - The least capacity needed.
   */
  public ensureCapacity(minimum: number): void {
    if (minimum <= this.capacity) {
      return;
    }
    let capacity = this.capacity;
    while (capacity < minimum) {
      capacity *= 2;
    }
    for (const name of this.fieldNames) {
      this.columns.set(
        name,
        resizeColumn(this.columnOf(name), capacity, this.fieldOf(name).initial),
      );
    }
    const ids = new Float64Array(capacity);
    ids.set(this.ids);
    this.ids = ids;
    const alive = new Uint8Array(capacity);
    alive.set(this.alive);
    this.alive = alive;
    const positions = new Float64Array(capacity * this.dimensions);
    positions.set(this.positions);
    this.positions = positions;
    const cellOfSlot = new Int32Array(capacity).fill(-1);
    cellOfSlot.set(this.cellOfSlot);
    this.cellOfSlot = cellOfSlot;
    this.capacity = capacity;
  }

  /**
   * Takes the lowest free slot of a free kind, growing the store if there is none, and resets its fields to their initial values.
   * @returns The slot.
   */
  public allocate(): number {
    const reused = this.free.pop();
    let slot: number;
    if (reused === undefined) {
      slot = this.highWater;
      this.highWater += 1;
      this.ensureCapacity(this.highWater);
    } else {
      slot = reused;
    }
    for (const name of this.fieldNames) {
      this.columnOf(name)[slot] = this.fieldOf(name).initial;
    }
    this.alive[slot] = 1;
    this.liveCount += 1;

    return slot;
  }

  /**
   * Frees the slot of a living mote of a free kind.
   * @param slot - The slot of a living mote.
   */
  public release(slot: number): void {
    this.unindexSlot(slot);
    this.slotOfId.delete(this.ids[slot] ?? -1);
    this.alive[slot] = 0;
    this.liveCount -= 1;
    this.free.push(slot);
  }

  /**
   * Records which cell a living free mote is in, from its position.
   * @param slot - The slot of a living mote of a free kind.
   */
  public indexSlot(slot: number): void {
    if (this.dimensions === 0) {
      return;
    }
    const start = slot * this.dimensions;
    const cell = this.space.cellContaining(
      Array.from(this.positions.subarray(start, start + this.dimensions)),
    );
    if (cell === undefined) {
      this.cellOfSlot[slot] = -1;

      return;
    }
    this.cellOfSlot[slot] = cell;
    const bucket = this.buckets.get(cell);
    if (bucket === undefined) {
      this.buckets.set(cell, [slot]);
    } else {
      bucket.push(slot);
    }
  }

  /**
   * Forgets the cell of a free mote, before it moves or dies.
   * @param slot - The slot.
   */
  public unindexSlot(slot: number): void {
    const cell = this.cellOfSlot[slot] ?? -1;
    if (cell < 0) {
      return;
    }
    const bucket = this.buckets.get(cell);
    if (bucket !== undefined) {
      const at = bucket.indexOf(slot);
      if (at >= 0) {
        bucket.splice(at, 1);
      }
      if (bucket.length === 0) {
        this.buckets.delete(cell);
      }
    }
    this.cellOfSlot[slot] = -1;
  }

  /**
   * Rebuilds the cell index of every living free mote from the positions.
   */
  public rebuildIndex(): void {
    this.buckets.clear();
    this.cellOfSlot.fill(-1);
    for (let slot = 0; slot < this.highWater; slot++) {
      if (this.alive[slot] === 1) {
        this.indexSlot(slot);
      }
    }
  }

  /**
   * The living motes of a free kind in a cell.
   * @param cell - A cell of the space.
   * @returns Their slots in ascending order.
   */
  public occupantsOf(cell: number): readonly number[] {
    return (this.buckets.get(cell) ?? []).toSorted((a, b) => a - b);
  }
}
