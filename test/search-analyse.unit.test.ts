import { describe, expect, it } from "vitest";
import { analyseMorris, analyseSobol } from "../src/search/analyse.ts";
import type { ParameterSpace, ParameterValue } from "../src/search/parameter.ts";
import { replicateSeed } from "../src/search/replicates.ts";
import type { Executor } from "../src/search/run.ts";

/** Literals of the hand-checked cases, named by their value. */
const NUM_0_01 = 0.01;
const NUM_0_8 = 0.8;
const NUM_12 = 12;
const NUM_1_2 = 1.2;
const NUM_5 = 5;
const NUM_7 = 7;
const NUM_9 = 9;

/** A model with a known dependence: the metric is 5 times the rate (real, [0, 1]) plus 3 times the size's position in its range (integer, [10, 20]) and does not depend on the mode (a choice). The seed adds the same offset to every point, which is what common replicate seeds do. */
const space: ParameterSpace = {
  rate: { kind: "real", min: 0, max: 1 },
  size: { kind: "integer", min: 10, max: 20 },
  mode: { kind: "choice", choices: ["slow", "fast", "steady"] },
};
const RATE_WEIGHT = 5;
const SIZE_WEIGHT = 3;
const SIZE_MIN = 10;
const SIZE_SPAN = 10;
const SEED = 4;
const REPLICATES = 3;
const MORRIS_LEVELS = 4;
const MORRIS_TRAJECTORIES = 6;
const SOBOL_ROWS = 512;
const SOBOL_RESAMPLES = 20;
/** The exact first-order indices of the toy model: variances 25/12 and 9/12 of a uniform unit coordinate give shares 25/34 and 9/34 (the integer size is a step function of its coordinate, so it is checked within a tolerance below). */
const SOBOL_TOLERANCE = 0.05;

function value(values: Readonly<Record<string, ParameterValue>>, key: string): number {
  const found = values[key];
  if (typeof found !== "number") {
    throw new TypeError(`${key} must be a number`);
  }

  return found;
}

function toy(
  values: Readonly<Record<string, ParameterValue>>,
  seed: number,
): Record<string, number> {
  return {
    outcome:
      RATE_WEIGHT * value(values, "rate") +
      (SIZE_WEIGHT * (value(values, "size") - SIZE_MIN)) / SIZE_SPAN +
      (seed % NUM_7) * NUM_0_01,
    other: 0,
  };
}

describe("analyseMorris", () => {
  it("returns the elementary-effect measures by parameter name, with the weights of the toy model as mu", async () => {
    const result = await analyseMorris({
      space,
      evaluate: toy,
      metric: "outcome",
      replicates: REPLICATES,
      seed: SEED,
      levels: MORRIS_LEVELS,
      trajectories: MORRIS_TRAJECTORIES,
    });
    expect(Object.keys(result)).toEqual(["rate", "size", "mode"]);
    expect(result.rate?.mu).toBeCloseTo(RATE_WEIGHT, NUM_9);
    expect(result.rate?.muStar).toBeCloseTo(RATE_WEIGHT, NUM_9);
    expect(result.mode?.muStar).toBeCloseTo(0, NUM_12);
    // The integer is rounded from its coordinate, so its effect is the weight to within the rounding of one step in ten.
    expect(result.size?.muStar).toBeGreaterThan(SIZE_WEIGHT * NUM_0_8);
    expect(result.size?.muStar).toBeLessThan(SIZE_WEIGHT * NUM_1_2);
  });

  it("runs each design point once per replicate with the replicate seeds of a search", async () => {
    const seeds = new Set<number>();
    let calls = 0;
    await analyseMorris({
      space,
      evaluate: (values, seed) => {
        seeds.add(seed);
        calls += 1;

        return toy(values, seed);
      },
      metric: "outcome",
      replicates: REPLICATES,
      seed: SEED,
      levels: MORRIS_LEVELS,
      trajectories: MORRIS_TRAJECTORIES,
    });
    const expected = Array.from({ length: REPLICATES }, (_, r) => replicateSeed(SEED, r));
    expect([...seeds].sort((a, b) => a - b)).toEqual(expected.toSorted((a, b) => a - b));
    expect(calls).toBe(MORRIS_TRAJECTORIES * (Object.keys(space).length + 1) * REPLICATES);
  });

  it("accepts an asynchronous model and an executor, and rejects a missing metric and zero replicates", async () => {
    let jobs = 0;
    const executor: Executor = {
      map: async (items, work) => {
        jobs += items.length;

        return Promise.all(items.map(work));
      },
    };
    const base = {
      space,
      evaluate: async (values: Readonly<Record<string, ParameterValue>>, seed: number) =>
        Promise.resolve(toy(values, seed)),
      metric: "outcome",
      replicates: 1,
      seed: SEED,
      levels: MORRIS_LEVELS,
      trajectories: MORRIS_TRAJECTORIES,
    };
    await analyseMorris({ ...base, executor });
    expect(jobs).toBe(MORRIS_TRAJECTORIES * (Object.keys(space).length + 1));
    await expect(analyseMorris({ ...base, metric: "absent" })).rejects.toThrow(RangeError);
    await expect(analyseMorris({ ...base, replicates: 0 })).rejects.toThrow(RangeError);
  });
});

describe("analyseSobol", () => {
  it("attributes the variance of the toy model to its parameters by name", async () => {
    const result = await analyseSobol({
      space,
      evaluate: toy,
      metric: "outcome",
      replicates: 2,
      seed: SEED,
      samples: SOBOL_ROWS,
      resamples: SOBOL_RESAMPLES,
    });
    expect(Object.keys(result)).toEqual(["rate", "size", "mode"]);
    const share =
      (RATE_WEIGHT * RATE_WEIGHT) / (RATE_WEIGHT * RATE_WEIGHT + SIZE_WEIGHT * SIZE_WEIGHT);
    expect(result.rate?.firstOrder.value).toBeGreaterThan(share - SOBOL_TOLERANCE);
    expect(result.rate?.firstOrder.value).toBeLessThan(share + SOBOL_TOLERANCE);
    expect(result.size?.firstOrder.value).toBeGreaterThan(1 - share - SOBOL_TOLERANCE);
    expect(result.size?.firstOrder.value).toBeLessThan(1 - share + SOBOL_TOLERANCE);
    expect(Math.abs(result.mode?.total.value ?? 1)).toBeLessThan(SOBOL_TOLERANCE / NUM_5);
    expect(result.rate?.total.interval[0]).toBeLessThanOrEqual(result.rate?.total.value ?? 0);
  });

  it("rejects a metric the model does not return and a model that ignores every parameter", async () => {
    const base = {
      space,
      evaluate: toy,
      replicates: 1,
      seed: SEED,
      samples: 8,
      resamples: 2,
    };
    await expect(analyseSobol({ ...base, metric: "absent" })).rejects.toThrow(RangeError);
    await expect(analyseSobol({ ...base, metric: "other" })).rejects.toThrow(RangeError);
  });
});
