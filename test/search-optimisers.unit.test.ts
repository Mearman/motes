import { describe, expect, it } from "vitest";
import { hypervolume2d, paretoFront } from "../src/search/pareto.ts";
import { runSearch } from "../src/search/run.ts";
import type { SearcherContext, Searcher } from "../src/search/searcher.ts";
import { createAnnealingSearcher } from "../src/search/searchers/annealing.ts";
import { createGeneticSearcher } from "../src/search/searchers/genetic.ts";
import { createGridSearcher } from "../src/search/searchers/grid.ts";
import { createLatinHypercubeSearcher } from "../src/search/searchers/latin-hypercube.ts";
import { createNsga2Searcher } from "../src/search/searchers/nsga2.ts";
import { createRandomSearcher } from "../src/search/searchers/random.ts";
import { createSobolSearcher } from "../src/search/searchers/sobol.ts";
import { rastrigin, rosenbrock, sphere, zdt1 } from "./support/benchmarks.ts";
import type { Benchmark } from "./support/benchmarks.ts";

/**
 * How the budgets and thresholds were chosen. Each configuration was run on search seeds 1 to 10 with one replicate (a scratch script, not committed) and the worst best-objective of the ten was doubled, rounded up to one significant figure, to give the threshold. The tests then run seeds 1 to 5, so a pass shows the searcher reaches the stated objective within the stated number of model evaluations with a margin of two on the worst seed measured. Measured worst of ten seeds (threshold): random on the 2-d sphere in 200 evaluations 0.40 (0.8); Latin hypercube 0.73 (1.5); Sobol 0.30 (0.6); annealing on the 3-d sphere in 1000 evaluations 0.073 (0.15) and on 2-d Rosenbrock 0.026 (0.06); the genetic algorithm on the 5-d sphere in 1000 evaluations 0.083 (0.2), on 2-d Rastrigin 1.03 (2.1) and on 2-d Rosenbrock 0.19 (0.4). NSGA-II on 5-d ZDT1 with 2000 evaluations (seeds 1 to 3, for run time) reached a hypervolume of at least 0.848 against the reference point (1.1, 1.1), where the optimum is 0.8767 and random search at the same budget reached at most 0.271 (threshold 0.8).
 */
/** Search seeds the single-objective cases run on, the first five. */
const SEED_COUNT = 5;
/** Search seeds the NSGA-II comparison runs on, the first three. */
const NSGA2_SEED_COUNT = 3;
/** Parameters of the sphere the annealing case searches. */
const ANNEALING_SPHERE_DIMENSIONS = 3;
/** Parameters of the sphere the genetic case searches. */
const GENETIC_SPHERE_DIMENSIONS = 5;
/** Parameters of the Rastrigin function the elitism case searches. */
const ELITISM_DIMENSIONS = 3;
/** Model evaluations the annealing cases are given, which is also the length of their cooling schedule. */
const ANNEALING_BUDGET = 1000;
/** Levels per parameter of the grid case. */
const GRID_LEVELS = 10;
/** Half-width of the sphere search box, so the grid spans [-5, 5]. */
const SPHERE_HALF_WIDTH = 5;
/** Decimal places of agreement for the exact grid minimum. */
const EXACT_PRECISION = 12;
/** Generations of the elitism case, of which the population best is recorded after each. */
const MIN_GENERATIONS = 40;
/** The population size of the constant-size case. */
const SMALL_POPULATION = 12;
/** Decimal places the failure report shows for a hypervolume. */
const REPORT_DECIMALS = 3;
/** Parameters of the ZDT1 problem NSGA-II is compared on. */
const ZDT1_DIMENSIONS = 5;
/** Both coordinates of the hypervolume reference point, just beyond the worst objective values of ZDT1. */
const HYPERVOLUME_REFERENCE = 1.1;
const SEEDS = Array.from({ length: SEED_COUNT }, (_, i) => i + 1);
/** NSGA-II sorts a population of twice its size every generation, which is quadratic in the population; the comparison against random search runs it on this many seeds, within a timeout that allows a loaded machine. */
const NSGA2_SEEDS = Array.from({ length: NSGA2_SEED_COUNT }, (_, i) => i + 1);
const SLOW_TEST_MS = 60_000;
const MODEL_BATCH = 8;

interface Case {
  readonly name: string;
  readonly problem: Benchmark;
  readonly make: (context: SearcherContext) => Searcher;
  readonly budget: number;
  readonly threshold: number;
  readonly batchSize?: number;
}

const annealing =
  (budget: number): ((context: SearcherContext) => Searcher) =>
  (context) =>
    createAnnealingSearcher({
      ...context,
      initialTemperature: 5,
      finalTemperature: 0.005,
      coolingMoves: budget,
      stepSize: 0.1,
    });

const cases: readonly Case[] = [
  {
    name: "random on the 2-d sphere",
    problem: sphere(2),
    make: (c) => createRandomSearcher(c),
    budget: 200,
    threshold: 0.8,
  },
  {
    name: "latin hypercube on the 2-d sphere",
    problem: sphere(2),
    make: (c) => createLatinHypercubeSearcher({ ...c, samples: 200 }),
    budget: 200,
    threshold: 1.5,
  },
  {
    name: "sobol on the 2-d sphere",
    problem: sphere(2),
    make: (c) => createSobolSearcher(c),
    budget: 200,
    threshold: 0.6,
  },
  {
    name: "annealing on the 3-d sphere",
    problem: sphere(ANNEALING_SPHERE_DIMENSIONS),
    make: annealing(ANNEALING_BUDGET),
    budget: 1000,
    threshold: 0.15,
    batchSize: 1,
  },
  {
    name: "annealing on 2-d Rosenbrock",
    problem: rosenbrock(2),
    make: annealing(ANNEALING_BUDGET),
    budget: 1000,
    threshold: 0.06,
    batchSize: 1,
  },
  {
    name: "genetic on the 5-d sphere",
    problem: sphere(GENETIC_SPHERE_DIMENSIONS),
    make: (c) => createGeneticSearcher({ ...c, populationSize: 30 }),
    budget: 1000,
    threshold: 0.2,
  },
  {
    name: "genetic on 2-d Rastrigin",
    problem: rastrigin(2),
    make: (c) => createGeneticSearcher({ ...c, populationSize: 30 }),
    budget: 1000,
    threshold: 2.1,
  },
  {
    name: "genetic on 2-d Rosenbrock",
    problem: rosenbrock(2),
    make: (c) => createGeneticSearcher({ ...c, populationSize: 30 }),
    budget: 1000,
    threshold: 0.4,
  },
];

async function bestValue(item: Case, seed: number): Promise<number> {
  const result = await runSearch({
    space: item.problem.space,
    objectives: item.problem.objectives,
    searcher: item.make,
    evaluate: item.problem.evaluate,
    budget: item.budget,
    replicates: 1,
    searchSeed: seed,
    batchSize: item.batchSize ?? MODEL_BATCH,
  });

  return Math.min(
    ...result.evaluations.map((evaluation) => evaluation.objectives[0] ?? Number.POSITIVE_INFINITY),
  );
}

describe("single-objective searchers reach their stated results", () => {
  it.each(cases)("$name", async (item) => {
    const bests = await Promise.all(SEEDS.map(async (seed) => bestValue(item, seed)));
    expect(Math.max(...bests)).toBeLessThan(item.threshold);
  });

  it("the grid finds the best of its levels, which for ten levels on the 2-d sphere is exact", async () => {
    const problem = sphere(2);
    const result = await runSearch({
      space: problem.space,
      objectives: problem.objectives,
      searcher: (c) => createGridSearcher({ ...c, levels: GRID_LEVELS }),
      evaluate: problem.evaluate,
      budget: 1000,
      replicates: 1,
      searchSeed: 1,
    });
    expect(result.evaluations.length).toBe(GRID_LEVELS * GRID_LEVELS);
    // Ten levels span [-5, 5] in steps of 10/9, so the nearest points to the origin are +-5/9 in each coordinate.
    const coordinate = SPHERE_HALF_WIDTH / (GRID_LEVELS - 1);
    const nearest = 2 * coordinate * coordinate;
    expect(Math.min(...result.evaluations.map((e) => e.objectives[0] ?? Number.NaN))).toBeCloseTo(
      nearest,
      EXACT_PRECISION,
    );
  });
});

describe("the genetic algorithm", () => {
  it("never loses the best of its population from one generation to the next", async () => {
    const problem = rastrigin(ELITISM_DIMENSIONS);
    const populationBests: number[] = [];
    await runSearch({
      space: problem.space,
      objectives: problem.objectives,
      searcher: (context) => {
        const inner = createGeneticSearcher({ ...context, populationSize: 10, eliteCount: 1 });

        return {
          name: inner.name,
          ask: (count) => inner.ask(count),
          tell: (results) => {
            inner.tell(results);
            const population = inner.state().population;
            if (inner.state().issued === 0 && population.length > 0) {
              populationBests.push(
                Math.min(...population.map((member) => member.objectives[0] ?? Number.NaN)),
              );
            }
          },
          state: () => inner.state(),
        };
      },
      evaluate: problem.evaluate,
      budget: 400,
      replicates: 1,
      searchSeed: 3,
      batchSize: 10,
    });
    const worsened = populationBests.filter(
      (best, i) => i > 0 && best > (populationBests[i - 1] ?? Number.NEGATIVE_INFINITY),
    );
    expect(populationBests.length).toBeGreaterThan(MIN_GENERATIONS);
    expect(worsened).toEqual([]);
  });

  it("rejects several objectives and an elite count that fills the population", () => {
    const context = { space: sphere(2).space, objectiveCount: 2, seed: 1 };
    expect(() => createGeneticSearcher(context)).toThrow(RangeError);
    expect(() =>
      createGeneticSearcher({ ...context, objectiveCount: 1, populationSize: 4, eliteCount: 4 }),
    ).toThrow(RangeError);
  });
});

describe("NSGA-II", () => {
  const problem = zdt1(ZDT1_DIMENSIONS);
  const reference: [number, number] = [HYPERVOLUME_REFERENCE, HYPERVOLUME_REFERENCE];
  const BUDGET = 2000;
  const POPULATION = 40;
  const THRESHOLD = 0.8;

  async function volume(
    make: (context: SearcherContext) => Searcher,
    seed: number,
  ): Promise<number> {
    const result = await runSearch({
      space: problem.space,
      objectives: problem.objectives,
      searcher: make,
      evaluate: problem.evaluate,
      budget: BUDGET,
      replicates: 1,
      searchSeed: seed,
      batchSize: POPULATION,
    });

    return hypervolume2d(
      paretoFront(result.evaluations).map((evaluation) => evaluation.objectives),
      reference,
    );
  }

  it(
    "covers more of the objective space than random search at the same budget, on every seed",
    async () => {
      const runs = await Promise.all(
        NSGA2_SEEDS.map(async (seed) => ({
          seed,
          evolved: await volume(
            (c) => createNsga2Searcher({ ...c, populationSize: POPULATION }),
            seed,
          ),
          random: await volume((c) => createRandomSearcher(c), seed),
        })),
      );
      const failures = runs
        .filter(({ evolved, random }) => !(evolved > random) || evolved < THRESHOLD)
        .map(
          ({ seed, evolved, random }) =>
            `seed ${String(seed)}: nsga2 ${evolved.toFixed(REPORT_DECIMALS)} random ${random.toFixed(REPORT_DECIMALS)}`,
        );
      expect(failures).toEqual([]);
    },
    SLOW_TEST_MS,
  );

  it("keeps a population of constant size and a population that never shrinks", async () => {
    const sizes: number[] = [];
    await runSearch({
      space: problem.space,
      objectives: problem.objectives,
      searcher: (context) => {
        const inner = createNsga2Searcher({ ...context, populationSize: SMALL_POPULATION });

        return {
          name: inner.name,
          ask: (count) => inner.ask(count),
          tell: (results) => {
            inner.tell(results);
            sizes.push(inner.state().population.length);
          },
          state: () => inner.state(),
        };
      },
      evaluate: problem.evaluate,
      budget: 120,
      replicates: 1,
      searchSeed: 2,
      batchSize: 12,
    });
    expect(new Set(sizes)).toEqual(new Set([SMALL_POPULATION]));
  });
});
