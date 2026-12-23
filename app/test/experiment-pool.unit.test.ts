import { readFileSync } from "node:fs";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";
import { createRng, createSearch, evaluateRun, mergeLogs } from "@mearman/motes-wasm";
import type { EvaluationRecord, RunRequest, Search, SearchOptions } from "@mearman/motes-wasm";
import { describe, expect, it } from "vitest";
import { WHOLE } from "../src/experiments/experiment.ts";
import type { Experiment } from "../src/experiments/experiment.ts";
import { csvText, jsonlText, readLog } from "../src/experiments/log-files.ts";
import { LogMismatchError, primeFromLog, runPool } from "../src/experiments/pool.ts";
import type { Evaluator, Pool, PoolState } from "../src/experiments/pool.ts";
import { libraryRows, librarySearch } from "./support/library-experiments.ts";
import type { LibraryExperiment } from "./support/library-experiments.ts";
import { budgetFor } from "../../test/support/test-budget.ts";

/** The address the command line's fixtures were written with (`--base-url`). */
const BASE = "https://mearman.github.io/motes/";
const FIXTURES = join(import.meta.dirname, "fixtures", "cli");
const SHUFFLE_SEED = 17;
/** Worker counts that differ from each other and from the batch sizes below. */
const FEW_WORKERS = 3;
const MANY_WORKERS = 7;
const WORKER_COUNTS = [1, FEW_WORKERS, MANY_WORKERS] as const;
const SHARD_COUNT = 3;
/** What one pooled search of the experiment costs on an idle host in milliseconds, taken as the slowest of repeated runs there. */
const MS_PER_SEARCH = 4;

function fixture(name: string): string {
  return readFileSync(join(FIXTURES, name), "utf8");
}

/** `motes search life --param size=8 --param-range density=0.1:0.6 --searcher random --objective density:max --budget 6 --replicates 2 --seed 3 --ticks 5 --batch-size 2`. */
const LIFE: LibraryExperiment = {
  batchSize: 2,
  budget: 6,
  model: "life",
  objectives: [{ direction: "maximise", name: "density" }],
  ranges: { density: { max: 0.6, min: 0.1 } },
  replicates: 2,
  searcher: { name: "random" },
  seed: 3,
  sensitivity: { method: { name: "sobol", samples: 4 }, metric: "density" },
  shard: WHOLE,
  ticks: 5,
  values: { size: 8 },
};

/** `motes search sandpile --param-range size=4:8 --param-range drive=random,centre --searcher grid --objective topplings:max --budget 4 --seed 2 --ticks 20`. */
const SANDPILE: LibraryExperiment = {
  ...LIFE,
  batchSize: 8,
  budget: 4,
  model: "sandpile",
  objectives: [{ direction: "maximise", name: "topplings" }],
  ranges: { drive: { choices: ["random", "centre"] }, size: { max: 8, min: 4 } },
  replicates: 1,
  searcher: { name: "grid" },
  seed: 2,
  ticks: 20,
  values: {},
};

/** A genetic search, whose candidates depend on every result, so a wrong order of telling would change them. */
const GENETIC: LibraryExperiment = {
  ...LIFE,
  batchSize: 3,
  budget: 24,
  searcher: { name: "genetic", populationSize: 4 },
};

/**
 * The searchers the other fixtures leave out, each over the life experiment above with a larger budget: `motes search life --param size=8 --param-range density=0.1:0.6 --searcher NAME --objective density:max --budget 16 --replicates 2 --seed 3 --ticks 5 --batch-size 2 --base-url https://mearman.github.io/motes/`. Annealing, CMA-ES and Bayesian optimisation choose each batch from the results of the last, so a wrong order of telling would change their candidates.
 */
const OTHER_SEARCHERS = [
  ["sobol", { name: "sobol" }],
  ["annealing", { name: "annealing" }],
  ["cmaes", { name: "cmaes" }],
  ["bayesian", { name: "bayesian" }],
] as const;

function searcherExperiment(searcher: Experiment["searcher"]): LibraryExperiment {
  return { ...LIFE, budget: 16, searcher };
}

/** Evaluators that perform runs with the engine but finish them in an order a seeded generator shuffles. */
interface Shuffled {
  readonly evaluators: readonly Evaluator[];
  /** Completes runs in shuffled order until the pool settles. */
  readonly drive: (pool: Pool) => Promise<PoolState>;
}

function shuffled(count: number, options: SearchOptions, seed: number): Shuffled {
  const rng = createRng(seed);
  const pending: {
    readonly run: RunRequest;
    readonly resolve: (record: EvaluationRecord) => void;
  }[] = [];
  const evaluators = Array.from({ length: count }, (): Evaluator => ({
    evaluate: async (run) =>
      new Promise((resolve) => {
        pending.push({ resolve, run });
      }),
  }));

  return {
    drive: async (pool) => {
      let settled: PoolState | undefined;
      void pool.finished.then((state) => {
        settled = state;
      });
      // One completion per turn of the event loop, so the pool reacts to each before the next.
      const step = async (): Promise<PoolState> => {
        await setImmediate();
        if (settled !== undefined) {
          return settled;
        }
        const [next] = pending.splice(rng.nextInt(Math.max(1, pending.length)), 1);
        next?.resolve(evaluateRun(options, next.run));

        return step();
      };

      return step();
    },
    evaluators,
  };
}

function sequentialLog(options: SearchOptions): string {
  const search = createSearch(options);
  try {
    while (!search.done) {
      search.runBatch();
    }

    return search.logJson();
  } finally {
    search[Symbol.dispose]();
  }
}

async function pooled(
  experiment: LibraryExperiment,
  workers: number,
  prior: readonly EvaluationRecord[] = [],
): Promise<{ readonly search: Search; readonly state: PoolState; readonly told: number }> {
  const options = librarySearch(experiment);
  const search = createSearch(options);
  const primed = primeFromLog(search, prior);
  const evaluators = shuffled(workers, options, SHUFFLE_SEED + workers);
  let told = 0;
  const pool = runPool({
    evaluators: evaluators.evaluators,
    events: {
      onRecord: () => {
        told += 1;
      },
      onState: () => undefined,
    },
    queued: primed.queued,
    search,
  });

  return { search, state: await evaluators.drive(pool), told };
}

describe("the experiment worker pool", () => {
  it.each([[LIFE], [GENETIC]])(
    "writes the sequential log byte for byte whatever the worker count and completion order (%#)",
    async (experiment) => {
      const expected = sequentialLog(librarySearch(experiment));
      const runs = await Promise.all(
        WORKER_COUNTS.map(async (workers) => pooled(experiment, workers)),
      );
      for (const { search, state } of runs) {
        expect(state).toBe("done");
        expect(search.logJson()).toBe(expected);
        search[Symbol.dispose]();
      }
    },
  );

  it.each([
    ["life", LIFE],
    ["sandpile", SANDPILE],
  ] as const)(
    "writes the JSON-lines log and CSV `motes search` writes for %s",
    async (name, experiment) => {
      const { search } = await pooled(experiment, FEW_WORKERS);
      const rows = await libraryRows(experiment, search.outcome().log, BASE);
      expect(jsonlText(rows)).toBe(fixture(`${name}.jsonl`));
      expect(csvText(rows)).toBe(fixture(`${name}.csv`));
      search[Symbol.dispose]();
    },
  );

  it.each(OTHER_SEARCHERS)(
    "writes the %s search's sequential log and the JSON-lines log `motes search` writes, whatever the worker count and completion order, with a share link on every row",
    async (name, searcher) => {
      const experiment = searcherExperiment(searcher);
      const expected = sequentialLog(librarySearch(experiment));
      const runs = await Promise.all(
        WORKER_COUNTS.map(async (workers) => pooled(experiment, workers)),
      );
      const written = await Promise.all(
        runs.map(async ({ search, state }) => {
          expect(state).toBe("done");
          expect(search.logJson()).toBe(expected);
          const { log } = search.outcome();
          const rows = await libraryRows(experiment, log, BASE);
          search[Symbol.dispose]();

          return rows;
        }),
      );
      for (const rows of written) {
        expect(rows).toHaveLength(experiment.budget);
        expect(rows.every((row) => row.link.startsWith(`${BASE}#/run/`))).toBe(true);
        expect(jsonlText(rows)).toBe(fixture(`life-${name}.jsonl`));
      }
    },
  );

  it("resumes from part of a log, performing only the rest, to the uninterrupted log", async () => {
    const whole = await pooled(GENETIC, FEW_WORKERS);
    const { log } = whole.search.outcome();
    const half = Math.floor(log.length / 2);
    const resumed = await pooled(GENETIC, MANY_WORKERS, log.slice(0, half).toReversed());
    expect(resumed.search.logJson()).toBe(whole.search.logJson());
    expect(resumed.told).toBe(log.length - half);
    whole.search[Symbol.dispose]();
    resumed.search[Symbol.dispose]();
  });

  it("refuses a log of another experiment", async () => {
    const other = await pooled({ ...LIFE, seed: LIFE.seed + 1 }, 1);
    const search = createSearch(librarySearch(LIFE));
    expect(() => primeFromLog(search, other.search.outcome().log)).toThrow(LogMismatchError);
    search[Symbol.dispose]();
    other.search[Symbol.dispose]();
  });

  it(
    "merges the logs of every shard into the unsharded log, and names a missing shard",
    { timeout: budgetFor(SHARD_COUNT + 1, MS_PER_SEARCH) },
    async () => {
      const whole = await pooled(LIFE, 1);
      const runs = await Promise.all(
        Array.from({ length: SHARD_COUNT }, async (_, position) =>
          pooled({ ...LIFE, shard: { count: SHARD_COUNT, index: position + 1 } }, FEW_WORKERS),
        ),
      );
      const shards = runs.map(({ search }) => search.outcome().log);
      for (const { search } of runs) {
        search[Symbol.dispose]();
      }
      expect(mergeLogs(shards)).toEqual(whole.search.outcome().log);
      expect(() => mergeLogs(shards.slice(1))).toThrow(RangeError);
      whole.search[Symbol.dispose]();
    },
  );

  it("reads back the log it writes", async () => {
    const { search } = await pooled(LIFE, 1);
    const { log } = search.outcome();
    expect(readLog(jsonlText(await libraryRows(LIFE, log, BASE)))).toEqual(log);
    search[Symbol.dispose]();
  });

  it("hands out nothing while paused, finishes after resuming, and stops for good when cancelled", async () => {
    const options = librarySearch(LIFE);
    const search = createSearch(options);
    const states: PoolState[] = [];
    const held: {
      readonly run: RunRequest;
      readonly resolve: (record: EvaluationRecord) => void;
    }[] = [];
    const evaluator: Evaluator = {
      evaluate: async (run) =>
        new Promise((resolve) => {
          held.push({ resolve, run });
        }),
    };
    const pool = runPool({
      evaluators: [evaluator],
      events: {
        onRecord: () => undefined,
        onState: (state) => {
          states.push(state);
        },
      },
      queued: [],
      search,
    });
    pool.pause();
    const [first] = held.splice(0);
    first?.resolve(evaluateRun(options, first.run));
    await setImmediate();
    expect(held).toHaveLength(0);
    pool.resume();
    await setImmediate();
    expect(held).toHaveLength(1);
    pool.cancel();
    expect(await pool.finished).toBe("cancelled");
    expect(states).toEqual(["running", "paused", "running", "cancelled"]);
    search[Symbol.dispose]();
  });

  it("fails with the evaluator's error", async () => {
    const search = createSearch(librarySearch(LIFE));
    const pool = runPool({
      evaluators: [{ evaluate: async () => Promise.reject(new RangeError("broken")) }],
      events: { onRecord: () => undefined, onState: () => undefined },
      queued: [],
      search,
    });
    expect(await pool.finished).toBe("failed");
    search[Symbol.dispose]();
  });
});
