import { createRng, createRngFromState } from "../../core/rng.ts";
import type { RngState } from "../../core/rng.ts";
import {
  expectCount,
  expectRecord,
  expectRngState,
  field,
  mixSeed,
  SEARCHER_STREAM,
} from "../internal.ts";
import { decodeUnit, parameterNames, validateSpace } from "../parameter.ts";
import type { Candidate } from "../parameter.ts";
import type { Searcher, SearcherContext } from "../searcher.ts";

/** The state of the random searcher: the generator and the next candidate id. */
export interface RandomState {
  readonly rng: RngState;
  readonly nextId: number;
}

/**
 * Draws a point uniformly from the unit cube.
 * @param rng - A generator with a `nextFloat`.
 * @param dimensions - The number of coordinates.
 * @returns The point.
 */
export function drawUnitPoint(
  rng: Readonly<{ nextFloat: () => number }>,
  dimensions: number,
): number[] {
  return Array.from({ length: dimensions }, () => rng.nextFloat());
}

/**
 * A searcher that samples the space uniformly at random, independently of every result. It is the baseline the others are measured against and never finishes on its own.
 * @param options - The space and the seed of the search.
 * @param restored - A value from `state()` to resume from.
 * @returns The searcher.
 * @throws RangeError when the space is invalid or `restored` is not a random-searcher state.
 */
export function createRandomSearcher(
  options: SearcherContext,
  restored?: unknown,
): Searcher & { state: () => RandomState } {
  validateSpace(options.space);
  const dimensions = parameterNames(options.space).length;
  let nextId = 0;
  let rng = createRng(mixSeed(options.seed, SEARCHER_STREAM));
  if (restored !== undefined) {
    const record = expectRecord(restored, "the random-searcher state");
    nextId = expectCount(field(record, "nextId"), "nextId");
    rng = createRngFromState(expectRngState(field(record, "rng"), "rng"));
  }

  return {
    name: "random",
    ask: (count: number): Candidate[] =>
      Array.from({ length: count }, () => ({
        id: nextId++,
        values: decodeUnit(options.space, drawUnitPoint(rng, dimensions)),
      })),
    tell(): void {
      // Random sampling ignores results.
    },
    state: () => ({ rng: rng.state(), nextId }),
  };
}
