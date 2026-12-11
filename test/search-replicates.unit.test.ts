import { describe, expect, it } from "vitest";
import { mean, replicateSeed, summarise } from "../src/search/replicates.ts";
import cases from "./fixtures/search-replicates-cases.json" with { type: "json" };

/** Reference values from scipy.stats.t.ppf(0.975, df) and a direct computation of the sample statistics. */
const T_975_ONE_DF = 12.706204736174694;
const T_975_FOUR_DF = 2.7764451051977934;
const T_975_THIRTY_DF = 2.0422724563012378;
/** The normal 0.975 quantile to two decimal places, which the table hands over to beyond 30 degrees of freedom. */
const NORMAL_Z_975 = 1.96;
/** Search seeds the replicate seed is compared across. */
const SEARCH_SEED = 5;
const OTHER_SEARCH_SEED = 6;
/** A replicate index other than 0 and 1. */
const LATER_INDEX = 3;
/** The replicate seed is a 32-bit unsigned integer. */
const SEED_LIMIT = cases.seedLimit;
/** The grid of seeds and indices that must give distinct replicate seeds. */
const GRID_SEEDS = 100;
const GRID_INDICES = 50;
/** The hand-checked sample 2, 4, 4, 4, 5: five values, mean 3.8, sample variance 1.2. */
const SAMPLE = cases.sample;
const SAMPLE_MEAN = 3.8;
const SAMPLE_VARIANCE = 1.2;
const SAMPLE_COUNT = 5;
/** Sample sizes either side of the last tabulated degree of freedom (30). */
const BEYOND_TABLE_COUNT = 32;
const LAST_TABLE_COUNT = 31;
/** Decimal places of agreement for exact arithmetic and for a quantile times a standard error. */
const EXACT_PRECISION = 12;
const INTERVAL_PRECISION = 10;
/** A hand-checked list whose mean is 3. */
const MEAN_LIST = cases.meanList;
const MEAN_OF_LIST = 3;

describe("replicateSeed", () => {
  it("depends on the search seed and the index, and is stable", () => {
    expect(replicateSeed(SEARCH_SEED, 0)).toBe(replicateSeed(SEARCH_SEED, 0));
    expect(replicateSeed(SEARCH_SEED, 0)).not.toBe(replicateSeed(SEARCH_SEED, 1));
    expect(replicateSeed(SEARCH_SEED, 0)).not.toBe(replicateSeed(OTHER_SEARCH_SEED, 0));
    expect(replicateSeed(SEARCH_SEED, LATER_INDEX)).toBeGreaterThanOrEqual(0);
    expect(replicateSeed(SEARCH_SEED, LATER_INDEX)).toBeLessThan(SEED_LIMIT);
  });

  it("does not collide over a grid of seeds and indices", () => {
    const seen = new Set<number>();
    for (let seed = 0; seed < GRID_SEEDS; seed++) {
      for (let index = 0; index < GRID_INDICES; index++) {
        seen.add(replicateSeed(seed, index));
      }
    }
    expect(seen.size).toBe(GRID_SEEDS * GRID_INDICES);
  });
});

describe("summarise", () => {
  it("computes the sample statistics and a t interval", () => {
    const summary = summarise(SAMPLE);
    expect(summary.count).toBe(SAMPLE_COUNT);
    expect(summary.mean).toBeCloseTo(SAMPLE_MEAN, EXACT_PRECISION);
    expect(summary.variance).toBeCloseTo(SAMPLE_VARIANCE, EXACT_PRECISION);
    expect(summary.standardError).toBeCloseTo(
      Math.sqrt(SAMPLE_VARIANCE / SAMPLE_COUNT),
      EXACT_PRECISION,
    );
    const half = T_975_FOUR_DF * Math.sqrt(SAMPLE_VARIANCE / SAMPLE_COUNT);
    expect(summary.interval[0]).toBeCloseTo(SAMPLE_MEAN - half, INTERVAL_PRECISION);
    expect(summary.interval[1]).toBeCloseTo(SAMPLE_MEAN + half, INTERVAL_PRECISION);
  });

  it("uses the two-sample table entry and the normal quantile beyond 30 degrees", () => {
    const two = summarise(cases.twoSample);
    expect(two.interval[1] - two.mean).toBeCloseTo(T_975_ONE_DF, INTERVAL_PRECISION);
    const thirtyTwo = summarise(Array.from({ length: BEYOND_TABLE_COUNT }, (_, i) => i % 2));
    expect((thirtyTwo.interval[1] - thirtyTwo.mean) / thirtyTwo.standardError).toBeCloseTo(
      NORMAL_Z_975,
      EXACT_PRECISION,
    );
    const lastTable = summarise(Array.from({ length: LAST_TABLE_COUNT }, (_, i) => i));
    expect((lastTable.interval[1] - lastTable.mean) / lastTable.standardError).toBeCloseTo(
      T_975_THIRTY_DF,
      INTERVAL_PRECISION,
    );
  });

  it("rejects too few or non-finite samples", () => {
    expect(() => summarise([1])).toThrow(RangeError);
    expect(() => summarise([1, Number.NaN])).toThrow(RangeError);
  });
});

describe("mean", () => {
  it("averages and rejects an empty list", () => {
    expect(mean(MEAN_LIST)).toBe(MEAN_OF_LIST);
    expect(() => mean([])).toThrow(RangeError);
  });
});
