import path from "node:path";
import { describe, expect, it } from "vitest";
import { isRecord } from "../src/search/internal.ts";
import type { ObjectiveSpec } from "../src/search/objective.ts";
import type { ParameterSpace, ParameterValue } from "../src/search/parameter.ts";
import { resumeFrom, runSearch } from "../src/search/run.ts";
import type { SearchOptions } from "../src/search/run.ts";
import type { Searcher, SearcherContext } from "../src/search/searcher.ts";
import { createBayesianSearcher } from "../src/search/searchers/bayesian.ts";
import type { BayesianOptions, BayesianState } from "../src/search/searchers/bayesian.ts";
import { createRandomSearcher } from "../src/search/searchers/random.ts";
import { loadMutant } from "./support/mutate.ts";
import type { Mutation } from "./support/mutate.ts";

/** Literals of the hand-checked cases, named by their value. */
const NUM_0_052 = 0.052;
const NUM_0_1 = 0.1;
const NUM_10 = 10;
const NUM_11 = 11;
const NUM_18 = 18;
const NUM_1_4 = 1.4;
const NUM_3 = 3;
const NUM_4 = 4;
const NUM_5 = 5;
const NUM_5_1 = 5.1;
const NUM_6 = 6;
const NUM_7 = 7;
const NUM_8 = 8;
const NUM_9 = 9;

/**
 * How the budgets and thresholds were chosen. Each problem was run on search seeds 1 to 10 with one replicate and one candidate per batch (a scratch script, not committed). The threshold is the known minimum plus twice the worst gap of the ten runs, rounded up. The tests run seeds 1 to 5 and also require the Bayesian result to be strictly better than random search at the same budget on every one of them. Branin (minimum 0.397887) in 30 evaluations: Bayesian worst 0.422, so threshold 0.45; random search over the same seeds 0.43 at best and 10.8 at worst. The one-dimensional function -(1.4 - 3x) sin(18x) on [0, 1.2] (minimum -1.48907, with about six local minima) in 15 evaluations: Bayesian worst -1.471, so threshold -1.45; random search -0.89 at worst.
 */
const SEEDS = [1, 2, NUM_3, NUM_4, NUM_5];
const BRANIN_MINIMUM = 0.397887;
const ONE_D_MINIMUM = -1.48907;
const SINGLE: readonly ObjectiveSpec[] = [{ name: "value", direction: "minimise" }];

interface Problem {
  readonly name: string;
  readonly space: ParameterSpace;
  readonly evaluate: (values: Readonly<Record<string, ParameterValue>>) => number;
  readonly budget: number;
  readonly threshold: number;
}

function numeric(values: Readonly<Record<string, ParameterValue>>, key: string): number {
  const value = values[key];
  if (typeof value !== "number") {
    throw new TypeError(`${key} must be a number`);
  }

  return value;
}

const problems: readonly Problem[] = [
  {
    name: "Branin",
    space: { x1: { kind: "real", min: -5, max: 10 }, x2: { kind: "real", min: 0, max: 15 } },
    evaluate(values) {
      const x = numeric(values, "x1");
      const y = numeric(values, "x2");
      const b = NUM_5_1 / (NUM_4 * Math.PI * Math.PI);
      const c = NUM_5 / Math.PI;
      const t = 1 / (NUM_8 * Math.PI);

      return (y - b * x * x + c * x - NUM_6) ** 2 + NUM_10 * (1 - t) * Math.cos(x) + NUM_10;
    },
    budget: 30,
    threshold: BRANIN_MINIMUM + NUM_0_052,
  },
  {
    name: "a one-dimensional multimodal function",
    space: { x: { kind: "real", min: 0, max: 1.2 } },
    evaluate: (values) =>
      -(NUM_1_4 - NUM_3 * numeric(values, "x")) * Math.sin(NUM_18 * numeric(values, "x")),
    budget: 15,
    threshold: -1.45,
  },
];

type Factory = (options: BayesianOptions, restored?: unknown) => Searcher<BayesianState>;

function searchOptions(
  problem: Problem,
  make: (context: SearcherContext) => Searcher,
  seed: number,
  batchSize = 1,
): SearchOptions {
  return {
    space: problem.space,
    objectives: SINGLE,
    searcher: make,
    evaluate: (values) => ({ value: problem.evaluate(values) }),
    budget: problem.budget,
    replicates: 1,
    searchSeed: seed,
    batchSize,
  };
}

async function best(
  problem: Problem,
  make: (context: SearcherContext) => Searcher,
  seed: number,
): Promise<number> {
  const result = await runSearch(searchOptions(problem, make, seed));

  return Math.min(...result.evaluations.map((e) => e.objectives[0] ?? Number.POSITIVE_INFINITY));
}

const create: Factory = (options, restored) => createBayesianSearcher(options, restored);

describe("Bayesian optimisation reaches its stated results", () => {
  it.each(problems)(
    "on $name, within the threshold and better than random search on every seed",
    async (problem) => {
      const outcomes = await Promise.all(
        SEEDS.map(async (seed) => ({
          seed,
          bayesian: await best(problem, (c) => create(c), seed),
          random: await best(problem, (c) => createRandomSearcher(c), seed),
        })),
      );
      const failures = outcomes
        .filter(({ bayesian, random }) => !(bayesian < problem.threshold) || !(bayesian < random))
        .map(
          ({ seed, bayesian, random }) =>
            `seed ${String(seed)}: bayesian ${String(bayesian)} random ${String(random)}`,
        );
      expect(failures).toEqual([]);
    },
  );

  it("finds the one-dimensional minimum to the known value", async () => {
    const [, oneDimensional] = problems;
    if (oneDimensional === undefined) {
      throw new Error("no problem");
    }
    expect(await best(oneDimensional, (c) => create(c), 1)).toBeCloseTo(ONE_D_MINIMUM, 2);
  });
});

describe("Bayesian determinism and resumption", () => {
  const problem = { ...(problems[1] ?? problems[0]), budget: 12 } as Problem;

  it("gives the same log for the same seed and a different one for another", async () => {
    const a = await runSearch(searchOptions(problem, (c) => create(c), NUM_4));
    const b = await runSearch(searchOptions(problem, (c) => create(c), NUM_4));
    const c = await runSearch(searchOptions(problem, (x) => create(x), NUM_5));
    expect(JSON.stringify(a.log)).toBe(JSON.stringify(b.log));
    expect(JSON.stringify(a.log)).not.toBe(JSON.stringify(c.log));
  });

  it("resumes from prefixes of its log, inside the design and after it, to the uninterrupted result", async () => {
    const full = await runSearch(searchOptions(problem, (c) => create(c), 2));
    const expected = JSON.stringify(full.log);
    const cuts = [1, NUM_3, NUM_4, NUM_7, full.log.length - 1];
    const resumed = await Promise.all(
      cuts.map(async (cut) =>
        resumeFrom(
          searchOptions(problem, (c) => create(c), 2),
          full.log.slice(0, cut),
        ),
      ),
    );
    expect(resumed.map((r) => JSON.stringify(r.log) === expected)).toEqual(cuts.map(() => true));
  });

  it("restores from state() through JSON to the same continuation", () => {
    const context = { space: problem.space, objectiveCount: 1, seed: 9 };
    const step = (target: Readonly<Searcher>, count: number): void => {
      target.tell(
        target.ask(count).map((candidate) => ({
          candidate,
          objectives: [problem.evaluate(candidate.values)],
        })),
      );
    };
    const live = create(context);
    for (const count of [2, 2, 2, 1, 1]) {
      step(live, count);
    }
    const saved: unknown = JSON.parse(JSON.stringify(live.state()));
    const restored = create(context, saved);
    for (const count of [1, NUM_3, 1]) {
      step(live, count);
      step(restored, count);
    }
    expect(JSON.stringify(restored.state())).toBe(JSON.stringify(live.state()));
    expect(JSON.stringify(restored.ask(2))).toBe(JSON.stringify(live.ask(2)));
  });

  it("restores a design in progress with candidates still awaiting results", () => {
    const context = { space: problem.space, objectiveCount: 1, seed: 3 };
    const live = create(context);
    const asked = live.ask(2);
    const saved: unknown = JSON.parse(JSON.stringify(live.state()));
    const restored = create(context, saved);
    expect(restored.ask(1)).toEqual(live.ask(1));
    const [first] = asked;
    if (first === undefined) {
      throw new Error("no candidate");
    }
    restored.tell([{ candidate: first, objectives: [0] }]);
    expect(restored.state().observations.length).toBe(1);
  });
});

describe("Bayesian proposals", () => {
  const space = problems[0]?.space ?? {};

  /** A searcher past its design, holding the observations of a smooth bowl. */
  function trained(options: Partial<BayesianOptions> = {}): Searcher<BayesianState> {
    const searcher = createBayesianSearcher({ space, objectiveCount: 1, seed: 6, ...options });
    for (let round = 0; round < NUM_3; round++) {
      const candidates = searcher.ask(NUM_3);
      searcher.tell(
        candidates.map((candidate) => ({
          candidate,
          objectives: [
            (numeric(candidate.values, "x1") - 2) ** 2 +
              (numeric(candidate.values, "x2") - NUM_8) ** 2,
          ],
        })),
      );
    }

    return searcher;
  }

  it("builds a batch of distinct points, each assuming the earlier ones are evaluated", () => {
    const batch = trained().ask(NUM_4);
    expect(batch.length).toBe(NUM_4);
    expect(new Set(batch.map((candidate) => JSON.stringify(candidate.values))).size).toBe(NUM_4);
  });

  it("proposes nothing while earlier candidates still await results", () => {
    const searcher = trained();
    expect(searcher.ask(2).length).toBe(2);
    expect(searcher.ask(2)).toEqual([]);
  });

  it("issues consecutive ids across the design and the proposals", () => {
    const searcher = trained();
    const ids = searcher.ask(NUM_3).map((candidate) => candidate.id);
    expect(ids).toEqual([NUM_9, NUM_10, NUM_11]);
  });

  it("rejects bad options, several objectives, an unknown or repeated result and a state that does not fit", () => {
    const context = { space, objectiveCount: 1, seed: 1 };
    expect(() => createBayesianSearcher({ ...context, objectiveCount: 2 })).toThrow(RangeError);
    expect(() => createBayesianSearcher({ ...context, initialSamples: 1 })).toThrow(RangeError);
    expect(() => createBayesianSearcher({ ...context, candidateCount: 0 })).toThrow(RangeError);
    expect(() => createBayesianSearcher({ ...context, localCount: -1 })).toThrow(RangeError);
    const searcher = createBayesianSearcher(context);
    const [candidate] = searcher.ask(1);
    if (candidate === undefined) {
      throw new Error("no candidate");
    }
    expect(() => {
      searcher.tell([{ candidate: { ...candidate, id: 99 }, objectives: [0] }]);
    }).toThrow(RangeError);
    expect(() => {
      searcher.tell([{ candidate, objectives: [0, 1] }]);
    }).toThrow(RangeError);
    searcher.tell([{ candidate, objectives: [0] }]);
    expect(() => {
      searcher.tell([{ candidate, objectives: [0] }]);
    }).toThrow(RangeError);
    expect(() =>
      createBayesianSearcher(context, {
        ...searcher.state(),
        observations: [{ point: [NUM_0_1], objective: 0 }],
      }),
    ).toThrow(RangeError);
  });
});

const SOURCE = path.resolve(import.meta.dirname, "../src/search/searchers/bayesian.ts");

interface Mutant {
  readonly createBayesianSearcher: Factory;
}

function isMutant(loaded: unknown): loaded is Mutant {
  return isRecord(loaded) && typeof loaded.createBayesianSearcher === "function";
}

const mutations: readonly Mutation[] = [
  {
    name: "the objective is recorded with the wrong sign",
    from: "objective: at(result.objectives, 0) })",
    to: "objective: -at(result.objectives, 0) })",
  },
  {
    name: "the proposal is the point of lowest predicted value, with no exploration",
    from: "const score = expectedImprovement(prediction, best);",
    to: "const score = -prediction.mean;",
  },
  {
    name: "the proposal is the most uncertain point, with no exploitation",
    from: "const score = expectedImprovement(prediction, best);",
    to: "const score = prediction.variance;",
  },
  {
    name: "earlier proposals of a batch are not assumed evaluated",
    from: "points.push(winner);",
    to: "points.push(at(points, 0));",
  },
  {
    name: "the hyperparameters are never fitted",
    from: "hyperparameters = fitHyperparameters(points, targets, hyperparameters ?? undefined);",
    to: "hyperparameters = { lengthScales: points[0]?.map(() => 1) ?? [], signalVariance: 1, noiseVariance: 1e-8 };",
  },
  {
    name: "the objectives are not centred",
    from: "(value - centre) / spread",
    to: "value / spread",
  },
  {
    name: "the local perturbations are centred on the worst point",
    from: "if (value < incumbentObjective) {",
    to: "if (value > incumbentObjective) {",
  },
];

/** Seeds a mutant runs on, the first two. */
const MUTANT_SEEDS = 2;

/** Whether the mutant keeps every stated result: stops at the first problem and seed that fails. */
async function keepsResults(make: Factory): Promise<boolean> {
  const runs = problems.flatMap((problem) =>
    SEEDS.slice(0, MUTANT_SEEDS).map((seed) => ({ problem, seed })),
  );

  return runs.reduce<Promise<boolean>>(async (chain, { problem, seed }) => {
    if (!(await chain)) {
      return false;
    }
    try {
      return (await best(problem, (c) => make(c), seed)) < problem.threshold;
    } catch {
      return false;
    }
  }, Promise.resolve(true));
}

describe("mutation checks: breaking a behaviour of Bayesian optimisation makes a stated result or property fail", () => {
  it.each(mutations)("$name", async (mutation) => {
    const mutant = await loadMutant(SOURCE, mutation, isMutant);
    const batch = mutant.createBayesianSearcher({
      space: problems[0]?.space ?? {},
      objectiveCount: 1,
      seed: 6,
    });
    for (let round = 0; round < NUM_3; round++) {
      batch.tell(
        batch.ask(NUM_3).map((candidate) => ({
          candidate,
          objectives: [numeric(candidate.values, "x1") ** 2],
        })),
      );
    }
    const distinct =
      new Set(batch.ask(NUM_4).map((candidate) => JSON.stringify(candidate.values))).size === NUM_4;
    const keeps = distinct && (await keepsResults(mutant.createBayesianSearcher));
    expect(keeps).toBe(false);
  });
});
