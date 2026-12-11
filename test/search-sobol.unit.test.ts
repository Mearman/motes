import { describe, expect, it } from "vitest";
import {
  createSobolSearcher,
  createSobolSequence,
  readSobolState,
  SOBOL_MAX_DIMENSIONS,
} from "../src/search/searchers/sobol.ts";
import shiftFixture from "./fixtures/search-sobol-shifts.json" with { type: "json" };
import reference from "./fixtures/sobol-reference.json" with { type: "json" };
import { unitSpace } from "./support/benchmarks.ts";

/** The reference points come from scipy.stats.qmc.Sobol(d=10, scramble=False), which uses the Joe-Kuo 6.21201 direction numbers, not from this code. */
const DIMENSIONS = 10;
const NET_BITS = 10;
/** Points drawn before the saved state is taken, an arbitrary count that is not a power of two. */
const POINTS_BEFORE_SAVE = 37;
/** Candidates asked of the scrambled searcher. */
const SCRAMBLED_ASK = 4;

function take(dimensions: number, count: number, shifts?: readonly number[]): number[][] {
  const sequence = createSobolSequence(dimensions, shifts === undefined ? {} : { shifts });

  return Array.from({ length: count }, () => sequence.next());
}

/** Whether the first 2^k points of the first two dimensions put exactly one point in every dyadic box of 2^a by 2^b cells, a + b = k. */
function netFailures(points: readonly number[][], k: number): string[] {
  const failures: string[] = [];
  for (let a = 0; a <= k; a++) {
    const b = k - a;
    const counts = new Array<number>(2 ** k).fill(0);
    for (const point of points) {
      const cell =
        Math.floor((point[0] ?? 0) * 2 ** a) * 2 ** b + Math.floor((point[1] ?? 0) * 2 ** b);
      counts[cell] = (counts[cell] ?? 0) + 1;
    }
    if (counts.some((count) => count !== 1)) {
      failures.push(`k=${String(k)} a=${String(a)}`);
    }
  }

  return failures;
}

describe("the Sobol sequence", () => {
  it("matches the published unscrambled points in ten dimensions", () => {
    expect(take(reference.dimensions, reference.points.length)).toEqual(reference.points);
  });

  it("is a (0, k, 2)-net on every power-of-two prefix, with and without a digital shift", () => {
    const { shifts } = shiftFixture;
    const failures: string[] = [];
    for (const shift of [undefined, shifts]) {
      const points = take(2, 2 ** NET_BITS, shift);
      for (let k = 0; k <= NET_BITS; k++) {
        failures.push(...netFailures(points.slice(0, 2 ** k), k));
      }
    }
    expect(failures).toEqual([]);
  });

  it("stratifies every coordinate of every dimension on power-of-two prefixes", () => {
    const failures: string[] = [];
    const points = take(SOBOL_MAX_DIMENSIONS, 2 ** NET_BITS);
    for (let k = 1; k <= NET_BITS; k++) {
      for (let d = 0; d < SOBOL_MAX_DIMENSIONS; d++) {
        const cells = new Set(points.slice(0, 2 ** k).map((p) => Math.floor((p[d] ?? 0) * 2 ** k)));
        if (cells.size !== 2 ** k) {
          failures.push(`k=${String(k)} d=${String(d)}`);
        }
      }
    }
    expect(failures).toEqual([]);
  });

  it("resumes from its state", () => {
    const sequence = createSobolSequence(DIMENSIONS);
    for (let i = 0; i < POINTS_BEFORE_SAVE; i++) {
      sequence.next();
    }
    const saved: unknown = JSON.parse(JSON.stringify(sequence.state()));
    const resumed = createSobolSequence(DIMENSIONS, { restored: readSobolState(saved) });
    expect([resumed.next(), resumed.next()]).toEqual([sequence.next(), sequence.next()]);
  });

  it("rejects unsupported dimensions", () => {
    expect(() => createSobolSequence(0)).toThrow(RangeError);
    expect(() => createSobolSequence(SOBOL_MAX_DIMENSIONS + 1)).toThrow(RangeError);
  });
});

describe("createSobolSearcher", () => {
  it("proposes the unscrambled points with consecutive ids", () => {
    const searcher = createSobolSearcher({
      space: unitSpace(DIMENSIONS),
      objectiveCount: 1,
      seed: 1,
      scramble: false,
    });
    const candidates = searcher.ask(reference.points.length);
    expect(candidates.map((c) => Object.values(c.values))).toEqual(reference.points);
    expect(candidates.map((c) => c.id)).toEqual(reference.points.map((_, i) => i));
  });

  it("scrambles with the seed: different seeds differ, the same seed repeats", () => {
    const first = (seed: number): unknown =>
      createSobolSearcher({ space: unitSpace(2), objectiveCount: 1, seed }).ask(SCRAMBLED_ASK);
    expect(first(1)).toEqual(first(1));
    expect(first(1)).not.toEqual(first(2));
  });
});
