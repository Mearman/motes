import type { Space } from "./topology.ts";

/**
 * The storage type of a field: a 64-bit float, a 32-bit signed integer or an unsigned byte.
 */
export type FieldType = "f64" | "i32" | "u8";

/**
 * How a field of an anchored kind is generated rather than stored from the start: a pure function of the cell, evaluated lazily one chunk of cells at a time when first needed. What a generator produces is never stored in a snapshot; only the cells that behaviours changed since are, so a large generated world serialises as its seed plus its edits.
 */
export interface GeneratorSpec {
  /** Selects the generated content; passed to `generate` so one function serves many worlds. */
  readonly seed: number;
  /** The number of consecutive cells realised together. At least 1. */
  readonly chunkSize: number;
  /**
   * The value of the field at a cell. It must be a pure function of its arguments: the same cell, space and seed give the same value whenever it is called, which is what lets chunks be realised in any order and regenerated for a snapshot. Use `valueNoise` and `fractalNoise` for terrain.
   * @param cell - The cell.
   * @param space - The space, for neighbour and position queries.
   * @param seed - The generator's seed.
   */
  readonly generate: (cell: number, space: Space, seed: number) => number;
}

/**
 * One typed field of a kind of mote.
 */
export interface FieldSpec {
  /** Generates the field's values lazily instead of starting every mote at `initial`. Only for anchored kinds. */
  readonly generator?: GeneratorSpec;
  /** How the field is stored. */
  readonly type: FieldType;
  /** The value a new mote starts with. */
  readonly initial: number;
  /**
   * Makes the field a conserved quantity: only `transfer` may move amounts of it between motes, each amount a multiple of this quantum (a power of two). Only `f64` fields can be conserved, and every value must be a multiple of the quantum so that transfers are exact.
   */
  readonly quantum?: number;
}

/**
 * A kind of mote: a name and the fields every mote of the kind has. Patches, turtles and generators are all kinds; the only structural difference is whether motes of the kind are anchored.
 */
export interface KindSpec {
  /** A unique name within the world. */
  readonly name: string;
  /**
   * An anchored kind has exactly one mote per cell of the space, created with the world and never destroyed, and the mote of cell `c` lives in slot `c`. A free kind has any number of motes, each with a position it can move through the space.
   */
  readonly anchored: boolean;
  /** The fields, by name. */
  readonly fields: Readonly<Record<string, FieldSpec>>;
}

/**
 * The typed array that stores one field of every mote of a kind.
 */
export type Column = Float64Array | Int32Array | Uint8Array;

/**
 * Creates a column of the given length filled with a value.
 * @param type - The field's storage type.
 * @param length - The number of slots.
 * @param initial - The value every slot starts with.
 * @returns The new column.
 */
export function createColumn(type: FieldType, length: number, initial: number): Column {
  const column =
    type === "f64"
      ? new Float64Array(length)
      : type === "i32"
        ? new Int32Array(length)
        : new Uint8Array(length);

  return column.fill(initial);
}

/**
 * Copies a column into a new one of a different length, keeping the common prefix and filling the rest.
 * @param column - The column to copy.
 * @param length - The new length.
 * @param fill - The value of slots beyond the old length.
 * @returns The new column, of the same storage type.
 */
export function resizeColumn(column: Column, length: number, fill: number): Column {
  const grown =
    column instanceof Float64Array
      ? new Float64Array(length)
      : column instanceof Int32Array
        ? new Int32Array(length)
        : new Uint8Array(length);
  grown.fill(fill);
  grown.set(column.subarray(0, Math.min(column.length, length)));

  return grown;
}

/**
 * Whether a number is a positive integer power of two or its reciprocal, by exact halving and doubling.
 * @param value - The number to test.
 * @returns True for 1, 2, 4, 0.5, 0.25 and so on.
 */
export function isPowerOfTwo(value: number): boolean {
  if (!Number.isFinite(value) || value <= 0) {
    return false;
  }
  let remaining = value;
  while (remaining >= 2) {
    remaining /= 2;
  }
  while (remaining < 1) {
    remaining *= 2;
  }

  return remaining === 1;
}

/**
 * Checks a kind's specification.
 * @param spec - The kind to check.
 * @throws RangeError when a conserved field is not `f64`, or its quantum or initial value is invalid.
 */
export function validateKind(spec: KindSpec): void {
  for (const [name, field] of Object.entries(spec.fields)) {
    if (field.generator !== undefined) {
      if (!spec.anchored) {
        throw new RangeError(
          `${spec.name}.${name}: only an anchored kind can have a generated field`,
        );
      }
      if (!Number.isInteger(field.generator.chunkSize) || field.generator.chunkSize < 1) {
        throw new RangeError(`${spec.name}.${name}: the chunk size must be a positive integer`);
      }
    }
    if (field.quantum === undefined) {
      continue;
    }
    if (field.type !== "f64") {
      throw new RangeError(`${spec.name}.${name}: a conserved field must be f64`);
    }
    if (!isPowerOfTwo(field.quantum)) {
      throw new RangeError(`${spec.name}.${name}: the quantum must be a positive power of two`);
    }
    if (field.initial % field.quantum !== 0) {
      throw new RangeError(
        `${spec.name}.${name}: the initial value must be a multiple of the quantum`,
      );
    }
  }
}
