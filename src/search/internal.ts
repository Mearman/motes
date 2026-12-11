import type { RngState } from "../core/rng.ts";

const RNG_WORDS = 4;
const U32_LIMIT = 4294967296;
const SPLITMIX_INCREMENT = 0x9e3779b9;
const SPLITMIX_MULTIPLIER_A = 0x85ebca6b;
const SPLITMIX_MULTIPLIER_B = 0xc2b2ae35;
const SPLITMIX_SHIFT_A = 16;
const SPLITMIX_SHIFT_B = 13;
const COMBINE_MULTIPLIER = 0x2545f491;

/** The one-word seed streams of a search, so that the searcher and the replicates never draw from the same sequence. */
export const SEARCHER_STREAM = 0x5ea4c4e5;
export const REPLICATE_STREAM = 0x7e91ca7e;

/**
 * The splitmix32 finaliser: a bijection of 32-bit words with full avalanche, built from exact integer operations only.
 * @param value - Any integer; only its low 32 bits are used.
 * @returns An unsigned 32-bit word.
 */
export function mix32(value: number): number {
  let z = (value + SPLITMIX_INCREMENT) >>> 0;
  z = Math.imul(z ^ (z >>> SPLITMIX_SHIFT_A), SPLITMIX_MULTIPLIER_A) >>> 0;
  z = Math.imul(z ^ (z >>> SPLITMIX_SHIFT_B), SPLITMIX_MULTIPLIER_B) >>> 0;

  return (z ^ (z >>> SPLITMIX_SHIFT_A)) >>> 0;
}

/**
 * Combines two integers into one well-mixed 32-bit seed. The result depends on the order of the arguments.
 * @param first - Any integer; only its low 32 bits are used.
 * @param second - Any integer; only its low 32 bits are used.
 * @returns An unsigned 32-bit seed.
 */
export function mixSeed(first: number, second: number): number {
  return mix32((mix32(first) ^ Math.imul(second >>> 0, COMBINE_MULTIPLIER)) >>> 0);
}

/** The exclusive upper bound of an unsigned 32-bit word. */
export const WORD_RANGE = U32_LIMIT;

/**
 * Reads an element of an array that must exist.
 * @param array - The array to read.
 * @param index - An integer index.
 * @returns The element.
 * @throws RangeError when `index` is outside the array.
 */
export function at<T>(array: readonly T[], index: number): T {
  const value = array[index];
  if (value === undefined) {
    throw new RangeError(
      `index ${String(index)} is outside an array of length ${String(array.length)}`,
    );
  }

  return value;
}

/**
 * The integers 0 to length - 1.
 * @param length - A non-negative integer.
 * @returns The indices.
 */
export function range(length: number): number[] {
  return Array.from({ length }, (_, index) => index);
}

/** A value that is a plain object keyed by strings. */
export function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Narrows a restored state to a record.
 * @param value - The unvalidated value.
 * @param what - What the value is, for the error message.
 * @returns The record.
 * @throws RangeError when `value` is not a plain object.
 */
export function expectRecord(value: unknown, what: string): Readonly<Record<string, unknown>> {
  if (!isRecord(value)) {
    throw new RangeError(`${what} must be an object`);
  }

  return value;
}

/**
 * Reads a field of a restored record.
 * @param record - The record.
 * @param key - The field name.
 * @returns The field, or undefined when absent.
 */
export function field(record: Readonly<Record<string, unknown>>, key: string): unknown {
  return record[key];
}

/**
 * Narrows a restored value to a finite number.
 * @param value - The unvalidated value.
 * @param what - What the value is, for the error message.
 * @returns The number.
 * @throws RangeError when `value` is not a finite number.
 */
export function expectNumber(value: unknown, what: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new RangeError(`${what} must be a finite number`);
  }

  return value;
}

/**
 * Narrows a restored value to a non-negative integer.
 * @param value - The unvalidated value.
 * @param what - What the value is, for the error message.
 * @returns The integer.
 * @throws RangeError when `value` is not a non-negative integer.
 */
export function expectCount(value: unknown, what: string): number {
  const number = expectNumber(value, what);
  if (!Number.isInteger(number) || number < 0) {
    throw new RangeError(`${what} must be a non-negative integer`);
  }

  return number;
}

/**
 * Narrows a restored value to an array.
 * @param value - The unvalidated value.
 * @param what - What the value is, for the error message.
 * @returns The elements as unknown values.
 * @throws RangeError when `value` is not an array.
 */
export function expectArray(value: unknown, what: string): readonly unknown[] {
  if (!Array.isArray(value)) {
    throw new RangeError(`${what} must be an array`);
  }
  const elements: unknown[] = Array.from<unknown>(value);

  return elements;
}

/**
 * Narrows a restored value to an array of finite numbers.
 * @param value - The unvalidated value.
 * @param what - What the value is, for the error message.
 * @returns The numbers.
 * @throws RangeError when `value` is not an array of finite numbers.
 */
export function expectNumberArray(value: unknown, what: string): number[] {
  return expectArray(value, what).map((element) => expectNumber(element, `${what} element`));
}

/**
 * Narrows a restored value to a generator state.
 * @param value - The unvalidated value.
 * @param what - What the value is, for the error message.
 * @returns The four state words.
 * @throws RangeError when `value` is not four unsigned 32-bit integers.
 */
export function expectRngState(value: unknown, what: string): RngState {
  const words = expectNumberArray(value, what);
  const [a, b, c, d] = words;
  if (
    words.length !== RNG_WORDS ||
    a === undefined ||
    b === undefined ||
    c === undefined ||
    d === undefined ||
    words.some((word) => !Number.isInteger(word) || word < 0 || word >= U32_LIMIT)
  ) {
    throw new RangeError(`${what} must hold four unsigned 32-bit integers`);
  }

  return [a, b, c, d];
}
