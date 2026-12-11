import { createColumn, resizeColumn } from "./kind.ts";
import type { Column, KindSpec } from "./kind.ts";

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

  /**
   * Creates the storage of a kind.
   * @param spec - The kind.
   * @param cellCount - The number of cells, which is the number of motes of an anchored kind.
   * @param dimensions - The dimension of the space.
   */
  public constructor(spec: KindSpec, cellCount: number, dimensions: number) {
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
    this.slotOfId.delete(this.ids[slot] ?? -1);
    this.alive[slot] = 0;
    this.liveCount -= 1;
    this.free.push(slot);
  }
}
