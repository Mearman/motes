import path from "node:path";
import { describe, expect, it } from "vitest";
import { isRecord } from "../src/search/internal.ts";
import { resumeFrom, runSearch } from "../src/search/run.ts";
import type { SearchOptions } from "../src/search/run.ts";
import type { Searcher, SearcherContext } from "../src/search/searcher.ts";
import {
  cmaesParameters,
  createCmaesSearcher,
  reflectUnit,
} from "../src/search/searchers/cmaes.ts";
import { ellipsoid, rastrigin, rosenbrock, sphere } from "./support/benchmarks.ts";
import type { Benchmark } from "./support/benchmarks.ts";
import { loadMutant } from "./support/mutate.ts";
import type { Mutation } from "./support/mutate.ts";

/** Literals of the hand-checked cases, named by their value. */
const NUM_0_1 = 0.1;
const NUM_0_25 = 0.25;
const NUM_0_4 = 0.4;
const NUM_0_5 = 0.5;
const NUM_0_75 = 0.75;
const NUM_12 = 12;
const NUM_13 = 13;
const NUM_1_25 = 1.25;
const NUM_1_5 = 1.5;
const NUM_2_5 = 2.5;
const NUM_3 = 3;
const NUM_3_5 = 3.5;
const NUM_4 = 4;
const NUM_47 = 47;
const NUM_5 = 5;
const NUM_6 = 6;
const NUM_7 = 7;
const NUM_8 = 8;
const NUM_84 = 84;
const NUM_NEG_0_25 = -0.25;
const NUM_NEG_1_5 = -1.5;

/**
 * How the budgets and thresholds were chosen. Each configuration was run on search seeds 1 to 10 with one replicate in batches of 8 (a scratch script, not committed) and the worst best-objective of the ten was doubled and rounded up to one significant figure to give the threshold; the tests run seeds 1 to 5. The ellipsoid has weights from 1 to 1e6 and its optimum off the centre of [-5, 5]^5; it is where the rank-one update shows, since without it the worst of ten seeds is 19 in 2500 evaluations. Measured worst of ten seeds (threshold): the 2-d sphere in 300 evaluations 5.5e-9 (2e-8); the 5-d sphere in 600 evaluations 7.0e-6 (2e-5); the ellipsoid in 2500 evaluations 7.9e-12 (2e-11); 2-d Rosenbrock in 1500 evaluations 1.8e-25 (4e-25), where 600 evaluations left two of ten seeds in the valley at 0.025 and 0.003; 2-d Rastrigin with a population of 100 in 3000 evaluations 5.4e-7 (2e-6), where the default population of 6 stalls in a local minimum at about 1 and a population of 60 left two seeds there.
 */
const SEED_COUNT = 5;
const SEEDS = Array.from({ length: SEED_COUNT }, (_, i) => i + 1);
const MODEL_BATCH = 8;
const RASTRIGIN_POPULATION = 100;

interface Case {
  readonly name: string;
  readonly problem: Benchmark;
  readonly populationSize?: number;
  readonly budget: number;
  readonly threshold: number;
}

const cases: readonly Case[] = [
  { name: "the 2-d sphere", problem: sphere(2), budget: 300, threshold: 2e-8 },
  { name: "the 5-d sphere", problem: sphere(NUM_5), budget: 600, threshold: 2e-5 },
  { name: "2-d Rosenbrock", problem: rosenbrock(2), budget: 1500, threshold: 4e-25 },
  {
    name: "the ill-conditioned 5-d ellipsoid",
    problem: ellipsoid(NUM_5),
    budget: 2500,
    threshold: 2e-11,
  },
  {
    name: "2-d Rastrigin with a large population",
    problem: rastrigin(2),
    populationSize: RASTRIGIN_POPULATION,
    budget: 3000,
    threshold: 2e-6,
  },
];

type Factory = (
  options: SearcherContext & { populationSize?: number },
  restored?: unknown,
) => Searcher;

function options(item: Case, make: Factory, seed: number): SearchOptions {
  return {
    space: item.problem.space,
    objectives: item.problem.objectives,
    searcher: (context) =>
      make(
        item.populationSize === undefined
          ? context
          : { ...context, populationSize: item.populationSize },
      ),
    evaluate: item.problem.evaluate,
    budget: item.budget,
    replicates: 1,
    searchSeed: seed,
    batchSize: MODEL_BATCH,
  };
}

async function worstBest(item: Case, make: Factory): Promise<number> {
  const bests = await Promise.all(
    SEEDS.map(async (seed) => {
      const result = await runSearch(options(item, make, seed));

      return Math.min(
        ...result.evaluations.map((e) => e.objectives[0] ?? Number.POSITIVE_INFINITY),
      );
    }),
  );

  return Math.max(...bests);
}

const create: Factory = (context, restored) => createCmaesSearcher(context, restored);

describe("CMA-ES reaches its stated results", () => {
  it.each(cases)("on $name", async (item) => {
    expect(await worstBest(item, create)).toBeLessThan(item.threshold);
  });
});

describe("CMA-ES strategy parameters", () => {
  it("uses the log-rank weights of Hansen for a population of six", () => {
    const parameters = cmaesParameters(2, NUM_6);
    const raw = [
      Math.log(NUM_3_5) - Math.log(1),
      Math.log(NUM_3_5) - Math.log(2),
      Math.log(NUM_3_5) - Math.log(NUM_3),
    ];
    const total = raw.reduce((a, b) => a + b, 0);
    expect(parameters.parents).toBe(NUM_3);
    parameters.weights.forEach((weight, i) => {
      expect(weight).toBeCloseTo((raw[i] ?? 0) / total, NUM_12);
    });
    expect(parameters.weights.reduce((a, b) => a + b, 0)).toBeCloseTo(1, NUM_12);
    expect(parameters.effectiveMass).toBeCloseTo(
      1 / parameters.weights.reduce((s, w) => s + w * w, 0),
      NUM_12,
    );
    expect(parameters.rankOneRate + parameters.rankMuRate).toBeLessThanOrEqual(1);
    expect(parameters.expectedNorm).toBeCloseTo(Math.SQRT2 * (1 - 1 / NUM_8 + 1 / NUM_84), NUM_12);
  });

  it("rejects a population below two and a dimension below one", () => {
    expect(() => cmaesParameters(2, 1)).toThrow(RangeError);
    expect(() => cmaesParameters(0, NUM_6)).toThrow(RangeError);
  });
});

describe("boundary repair by reflection", () => {
  it("folds values back into the unit interval", () => {
    expect(reflectUnit(NUM_0_4)).toBe(NUM_0_4);
    expect(reflectUnit(NUM_1_25)).toBe(NUM_0_75);
    expect(reflectUnit(NUM_NEG_0_25)).toBe(NUM_0_25);
    expect(reflectUnit(NUM_2_5)).toBe(NUM_0_5);
    expect(reflectUnit(NUM_NEG_1_5)).toBe(NUM_0_5);
    expect(reflectUnit(1)).toBe(1);
    expect(reflectUnit(0)).toBe(0);
  });

  it("keeps every proposed point inside the search box even with a huge step", async () => {
    const problem = sphere(NUM_3);
    const result = await runSearch({
      ...options({ name: "box", problem, budget: 200, threshold: 0 }, create, 1),
      searcher: (context) => createCmaesSearcher({ ...context, initialSigma: 50 }),
    });
    const outside = result.log.filter((record) =>
      Object.values(record.candidate.values).some(
        (value) => typeof value !== "number" || Math.abs(value) > NUM_5,
      ),
    );
    expect(outside).toEqual([]);
  });
});

describe("CMA-ES determinism and resumption", () => {
  const item = cases[2] ?? cases[0];
  if (item === undefined) {
    throw new Error("no cases");
  }
  const small = { ...item, budget: 160 };

  it("gives the same log for the same seed and a different one for another seed", async () => {
    const a = await runSearch(options(small, create, NUM_7));
    const b = await runSearch(options(small, create, NUM_7));
    const c = await runSearch(options(small, create, NUM_8));
    expect(JSON.stringify(a.log)).toBe(JSON.stringify(b.log));
    expect(JSON.stringify(a.log)).not.toBe(JSON.stringify(c.log));
  });

  it("resumes from a prefix of its log, mid-generation, to the uninterrupted result", async () => {
    const full = await runSearch(options(small, create, NUM_3));
    const expected = JSON.stringify(full.log);
    const cuts = [1, NUM_5, NUM_8, NUM_13, NUM_47, full.log.length - 1];
    const resumed = await Promise.all(
      cuts.map(async (cut) => resumeFrom(options(small, create, NUM_3), full.log.slice(0, cut))),
    );
    expect(resumed.map((result) => JSON.stringify(result.log) === expected)).toEqual(
      cuts.map(() => true),
    );
  });

  it("restores from state() through JSON to the same continuation, mid-generation", () => {
    const context = { space: item.problem.space, objectiveCount: 1, seed: 11 };
    const step = (target: Readonly<Searcher>, count: number): void => {
      target.tell(
        target.ask(count).map((candidate) => ({
          candidate,
          objectives: [item.problem.evaluate(candidate.values, 0).value ?? 0],
        })),
      );
    };
    const live = create(context);
    for (const count of [NUM_3, NUM_3, NUM_5, NUM_4, NUM_8, 2]) {
      step(live, count);
    }
    const saved: unknown = JSON.parse(JSON.stringify(live.state()));
    const restored = create(context, saved);
    for (const count of [NUM_6, NUM_8, NUM_8, NUM_8, 1]) {
      step(live, count);
      step(restored, count);
    }
    expect(JSON.stringify(restored.state())).toBe(JSON.stringify(live.state()));
    expect(JSON.stringify(restored.ask(MODEL_BATCH))).toBe(JSON.stringify(live.ask(MODEL_BATCH)));
  });

  it("rejects bad options, several objectives, unknown results and a state that does not fit", () => {
    const context = { space: sphere(2).space, objectiveCount: 1, seed: 1 };
    expect(() => createCmaesSearcher({ ...context, objectiveCount: 2 })).toThrow(RangeError);
    expect(() => createCmaesSearcher({ ...context, initialSigma: 0 })).toThrow(RangeError);
    expect(() => createCmaesSearcher({ ...context, initialMean: [NUM_0_5] })).toThrow(RangeError);
    expect(() => createCmaesSearcher({ ...context, initialMean: [NUM_0_5, NUM_1_5] })).toThrow(
      RangeError,
    );
    expect(() => createCmaesSearcher({ ...context, populationSize: 1 })).toThrow(RangeError);
    const searcher = createCmaesSearcher(context);
    const [candidate] = searcher.ask(1);
    if (candidate === undefined) {
      throw new Error("no candidate");
    }
    expect(() => {
      searcher.tell([{ candidate: { ...candidate, id: 99 }, objectives: [0] }]);
    }).toThrow(RangeError);
    searcher.tell([{ candidate, objectives: [0] }]);
    expect(() => {
      searcher.tell([{ candidate, objectives: [0] }]);
    }).toThrow(RangeError);
    expect(() => createCmaesSearcher(context, { ...searcher.state(), mean: [NUM_0_1] })).toThrow(
      RangeError,
    );
    expect(() => createCmaesSearcher({ ...context, populationSize: 4 }, searcher.state())).toThrow(
      RangeError,
    );
  });
});

const SOURCE = path.resolve(import.meta.dirname, "../src/search/searchers/cmaes.ts");

interface Mutant {
  readonly createCmaesSearcher: Factory;
}

function isMutant(loaded: unknown): loaded is Mutant {
  return isRecord(loaded) && typeof loaded.createCmaesSearcher === "function";
}

const mutations: readonly Mutation[] = [
  {
    name: "the step size grows when the path is short and shrinks when it is long",
    from: "(stepPathLength / strategy.expectedNorm - 1)",
    to: "(1 - stepPathLength / strategy.expectedNorm)",
  },
  {
    name: "the step size is never adapted",
    from: "sigma *= exp(",
    to: "sigma *= 1 + 0 * exp(",
  },
  {
    name: "the rank-one update is dropped",
    from: "rankOneRate * at(covariancePath, i) * at(covariancePath, j)",
    to: "0 * at(covariancePath, i) * at(covariancePath, j)",
  },
  {
    name: "the rank-mu update is dropped",
    from: "rankMuRate * rankMu",
    to: "0 * rankMu",
  },
  {
    name: "the population is ranked best-last",
    from: "at(values, a) - at(values, b) || a - b",
    to: "at(values, b) - at(values, a) || a - b",
  },
  {
    name: "points are sampled with the variance instead of the standard deviation as the factor",
    from: "at(model.axes.scales, j) * gaussian(rng)",
    to: "at(model.axes.scales, j) * at(model.axes.scales, j) * gaussian(rng)",
  },
  {
    name: "the recombination weights are equal",
    from: "log((populationSize + 1) / 2) - log(i + 1)",
    to: "1 + 0 * log(i + 1)",
  },
  {
    name: "the mean moves only half way to the recombined point",
    from: "value + sigma * at(meanStep, i)",
    to: "value + 0.5 * sigma * at(meanStep, i)",
  },
];

describe("mutation checks: breaking a behaviour of CMA-ES makes a stated result fail", () => {
  it.each(mutations)("$name", async (mutation) => {
    const mutant = await loadMutant(SOURCE, mutation, isMutant);
    const outcomes = await Promise.all(
      cases.map(async (item) => {
        try {
          return (await worstBest(item, mutant.createCmaesSearcher)) < item.threshold;
        } catch {
          return false;
        }
      }),
    );
    expect(outcomes).toContain(false);
  });
});
