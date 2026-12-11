import { describe, expect, it } from "vitest";
import { mean, replicateSeed, summarise } from "../src/search/replicates.ts";

/** Reference values from scipy.stats.t.ppf(0.975, df) and a direct computation of the sample statistics. */
const T_975: Record<number, number> = {
  1: 12.706204736174694,
  4: 2.7764451051977934,
  30: 2.0422724563012378,
};

describe("replicateSeed", () => {
  it("depends on the search seed and the index, and is stable", () => {
    expect(replicateSeed(5, 0)).toBe(replicateSeed(5, 0));
    expect(replicateSeed(5, 0)).not.toBe(replicateSeed(5, 1));
    expect(replicateSeed(5, 0)).not.toBe(replicateSeed(6, 0));
    expect(replicateSeed(5, 3)).toBeGreaterThanOrEqual(0);
    expect(replicateSeed(5, 3)).toBeLessThan(4294967296);
  });

  it("does not collide over a grid of seeds and indices", () => {
    const seen = new Set<number>();
    for (let seed = 0; seed < 100; seed++) {
      for (let index = 0; index < 50; index++) {
        seen.add(replicateSeed(seed, index));
      }
    }
    expect(seen.size).toBe(5000);
  });
});

describe("summarise", () => {
  it("computes the sample statistics and a t interval", () => {
    const summary = summarise([2, 4, 4, 4, 5]);
    expect(summary.count).toBe(5);
    expect(summary.mean).toBeCloseTo(3.8, 12);
    expect(summary.variance).toBeCloseTo(1.2, 12);
    expect(summary.standardError).toBeCloseTo(Math.sqrt(1.2 / 5), 12);
    const half = (T_975[4] ?? 0) * Math.sqrt(1.2 / 5);
    expect(summary.interval[0]).toBeCloseTo(3.8 - half, 10);
    expect(summary.interval[1]).toBeCloseTo(3.8 + half, 10);
  });

  it("uses the two-sample table entry and the normal quantile beyond 30 degrees", () => {
    const two = summarise([1, 3]);
    expect(two.interval[1] - two.mean).toBeCloseTo(T_975[1] ?? 0, 10);
    const thirtyTwo = summarise(Array.from({ length: 32 }, (_, i) => i % 2));
    expect((thirtyTwo.interval[1] - thirtyTwo.mean) / thirtyTwo.standardError).toBeCloseTo(
      1.96,
      12,
    );
    const lastTable = summarise(Array.from({ length: 31 }, (_, i) => i));
    expect((lastTable.interval[1] - lastTable.mean) / lastTable.standardError).toBeCloseTo(
      T_975[30] ?? 0,
      10,
    );
  });

  it("rejects too few or non-finite samples", () => {
    expect(() => summarise([1])).toThrow(RangeError);
    expect(() => summarise([1, Number.NaN])).toThrow(RangeError);
  });
});

describe("mean", () => {
  it("averages and rejects an empty list", () => {
    expect(mean([1, 2, 6])).toBe(3);
    expect(() => mean([])).toThrow(RangeError);
  });
});
