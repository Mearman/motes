import { createRng } from "../../core/rng.ts";
import {
  at,
  expectCount,
  expectNumberArray,
  expectRecord,
  field,
  mixSeed,
  SEARCHER_STREAM,
  WORD_RANGE,
} from "../internal.ts";
import { decodeUnit, parameterNames, validateSpace } from "../parameter.ts";
import type { Candidate } from "../parameter.ts";
import type { Searcher, SearcherContext } from "../searcher.ts";
import { SOBOL_DIRECTIONS } from "../tables.ts";

/** The precision of a Sobol coordinate: points are 32-bit integers divided by 2^32. */
const BITS = 32;

/** The state of a Sobol sequence: the index of the next point and the current point as 32-bit integers (before scrambling). */
export interface SobolState {
  readonly index: number;
  readonly point: readonly number[];
}

/**
 * The direction numbers v_1 to v_32 of one dimension, as 32-bit integers (v_k = m_k * 2^(32 - k)).
 * @param dimension - Zero for the first dimension.
 * @returns The 32 direction numbers.
 */
function directionNumbers(dimension: number): number[] {
  const { polynomial, initial } = at(SOBOL_DIRECTIONS, dimension);
  const degree = initial.length;
  const m: number[] = degree === 0 ? Array.from({ length: BITS }, () => 1) : [...initial];
  for (let i = degree + 1; i <= BITS; i++) {
    const base = at(m, i - degree - 1);
    let value = (base ^ (base << degree)) >>> 0;
    for (let k = 1; k < degree; k++) {
      if (((polynomial >>> (degree - k)) & 1) === 1) {
        value = (value ^ (at(m, i - k - 1) << k)) >>> 0;
      }
    }
    m.push(value);
  }

  return m.map((value, k) => (value << (BITS - k - 1)) >>> 0);
}

/** The most dimensions the direction-number table covers. */
export const SOBOL_MAX_DIMENSIONS = SOBOL_DIRECTIONS.length;

/** What shapes a Sobol sequence beyond its dimension. */
export interface SobolSequenceOptions {
  /** A 32-bit digital shift per dimension, XORed into every point; it keeps the net structure of every prefix of 2^k points. */
  readonly shifts?: readonly number[] | undefined;
  /** A state from {@link SobolSequence.state} to resume from. */
  readonly restored?: SobolState | undefined;
}

/** A Sobol sequence in the unit cube, built by the Gray-code construction. */
export interface SobolSequence {
  /**
   * The next point, starting with the origin when unscrambled.
   * @returns One coordinate in [0, 1) per dimension.
   */
  next: () => number[];
  /**
   * Captures the position in the sequence.
   * @returns A JSON-serialisable state.
   */
  state: () => SobolState;
}

/**
 * Creates a Sobol sequence.
 * @param dimensions - The number of dimensions, at most {@link SOBOL_MAX_DIMENSIONS}.
 * @param options - The digital shifts and the state to resume from, both optional.
 * @returns The sequence.
 * @throws RangeError when `dimensions` is unsupported or `shifts` or `restored` do not match it.
 */
export function createSobolSequence(
  dimensions: number,
  options: SobolSequenceOptions = {},
): SobolSequence {
  const { shifts, restored } = options;
  if (!Number.isInteger(dimensions) || dimensions < 1 || dimensions > SOBOL_MAX_DIMENSIONS) {
    throw new RangeError(
      `Sobol dimensions must be an integer in [1, ${String(SOBOL_MAX_DIMENSIONS)}]`,
    );
  }
  if (shifts !== undefined && shifts.length !== dimensions) {
    throw new RangeError("one digital shift per dimension is required");
  }
  if (restored !== undefined && restored.point.length !== dimensions) {
    throw new RangeError("the restored point has the wrong number of dimensions");
  }
  const directions = Array.from({ length: dimensions }, (_, d) => directionNumbers(d));
  let index = restored?.index ?? 0;
  let point: number[] =
    restored === undefined ? Array.from({ length: dimensions }, () => 0) : [...restored.point];

  return {
    next(): number[] {
      if (index >= WORD_RANGE) {
        throw new RangeError("the Sobol sequence is exhausted after 2^32 points");
      }
      if (index > 0) {
        // The point of index n differs from the point of n - 1 by the direction number of the lowest zero bit of n - 1, which is the number of trailing zeros of n.
        const bit = BITS - 1 - Math.clz32(index & -index);
        point = point.map((coordinate, d) => (coordinate ^ at(at(directions, d), bit)) >>> 0);
      }
      index += 1;

      return point.map(
        (coordinate, d) =>
          ((coordinate ^ (shifts === undefined ? 0 : at(shifts, d))) >>> 0) / WORD_RANGE,
      );
    },
    state: () => ({ index, point: [...point] }),
  };
}

export interface SobolOptions extends SearcherContext {
  /** Whether to apply a random digital shift drawn from the search seed. Defaults to true; unscrambled, the first point is the origin. */
  readonly scramble?: boolean;
}

/**
 * Validates a restored sequence state.
 * @param value - A value from `state()`, possibly after a JSON round trip.
 * @returns The state.
 * @throws RangeError when `value` is not a Sobol state.
 */
export function readSobolState(value: unknown): SobolState {
  const record = expectRecord(value, "the Sobol state");

  return {
    index: expectCount(field(record, "index"), "the Sobol index"),
    point: expectNumberArray(field(record, "point"), "the Sobol point"),
  };
}

/**
 * A searcher that proposes the points of a (optionally digitally shifted) Sobol sequence, a low-discrepancy cover of the unit cube. It never finishes on its own, but 2^32 points is the limit.
 * @param options - The space, seed and whether to scramble.
 * @param restored - A value from `state()` to resume from.
 * @returns The searcher.
 */
export function createSobolSearcher(
  options: SobolOptions,
  restored?: unknown,
): Searcher & { state: () => SobolState } {
  validateSpace(options.space);
  const dimensions = parameterNames(options.space).length;
  const rng = createRng(mixSeed(options.seed, SEARCHER_STREAM));
  const shifts =
    options.scramble === false
      ? undefined
      : Array.from({ length: dimensions }, () => rng.nextU32());
  const initial = restored === undefined ? undefined : readSobolState(restored);
  const sequence = createSobolSequence(dimensions, {
    shifts,
    ...(initial === undefined ? {} : { restored: initial }),
  });
  let nextId = initial?.index ?? 0;

  return {
    name: "sobol",
    ask(count: number): Candidate[] {
      return Array.from({ length: count }, () => ({
        id: nextId++,
        values: decodeUnit(options.space, sequence.next()),
      }));
    },
    tell(): void {
      // A Sobol sequence is not adaptive.
    },
    state: () => sequence.state(),
  };
}
