import { createRng } from "../../core/rng.ts";
import type { Rng } from "../../core/rng.ts";
import { at, expectCount, expectRecord, field, mixSeed, SEARCHER_STREAM } from "../internal.ts";
import { decodeUnit, parameterNames, validateSpace } from "../parameter.ts";
import type { Candidate } from "../parameter.ts";
import type { Searcher, SearcherContext } from "../searcher.ts";

export interface LatinHypercubeOptions extends SearcherContext {
  /** The size of the design: each parameter's unit interval is cut into this many equal strata, each holding exactly one point. */
  readonly samples: number;
}

/** The state of the Latin hypercube searcher: how many design points have been issued. The design itself follows from the seed. */
export interface LatinHypercubeState {
  readonly next: number;
}

function shuffled(rng: Readonly<Rng>, length: number): number[] {
  const order = Array.from({ length }, (_, i) => i);
  for (let i = length - 1; i > 0; i--) {
    const j = rng.nextInt(i + 1);
    const held = at(order, i);
    order[i] = at(order, j);
    order[j] = held;
  }

  return order;
}

/**
 * A searcher that issues a Latin hypercube design: one point in each of `samples` equal strata of every parameter, with the strata of different parameters paired at random and each point placed uniformly within its cell. It finishes after `samples` candidates.
 * @param options - The space, seed and design size.
 * @param restored - A value from `state()` to resume from.
 * @returns The searcher.
 * @throws RangeError when the space is invalid, `samples` is not a positive integer or `restored` is not a Latin-hypercube state.
 */
export function createLatinHypercubeSearcher(
  options: LatinHypercubeOptions,
  restored?: unknown,
): Searcher & { state: () => LatinHypercubeState } {
  validateSpace(options.space);
  if (!Number.isInteger(options.samples) || options.samples < 1) {
    throw new RangeError("samples must be a positive integer");
  }
  const { samples } = options;
  const dimensions = parameterNames(options.space).length;
  const rng = createRng(mixSeed(options.seed, SEARCHER_STREAM));
  const strata = Array.from({ length: dimensions }, () => shuffled(rng, samples));
  const jitter = Array.from({ length: samples }, () =>
    Array.from({ length: dimensions }, () => rng.nextFloat()),
  );
  let next = 0;
  if (restored !== undefined) {
    next = expectCount(field(expectRecord(restored, "the Latin hypercube state"), "next"), "next");
    if (next > samples) {
      throw new RangeError("the restored position is beyond the design");
    }
  }

  return {
    name: "latin-hypercube",
    ask(count: number): Candidate[] {
      const issued: Candidate[] = [];
      while (issued.length < count && next < samples) {
        const row = next;
        const point = strata.map((order, d) => (at(order, row) + at(at(jitter, row), d)) / samples);
        issued.push({ id: row, values: decodeUnit(options.space, point) });
        next += 1;
      }

      return issued;
    },
    tell(): void {
      // A Latin hypercube design is fixed in advance.
    },
    state: () => ({ next }),
  };
}
