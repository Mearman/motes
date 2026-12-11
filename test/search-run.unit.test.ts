import { describe, expect, it } from "vitest";
import type { Executor, SearchOptions } from "../src/search/run.ts";
import { resumeFrom, runSearch } from "../src/search/run.ts";
import type { Evaluation } from "../src/search/searcher.ts";
import { sphere } from "./support/benchmarks.ts";
import { searcherCases } from "./support/searchers.ts";
import type { SearcherCase } from "./support/searchers.ts";

const SEED = 20260;
const DIMENSIONS = 3;
const BUDGET = 150;
const REPLICATES = 3;
const BATCH = 5;
/** Cut points of the log: inside the first batch, mid-replicate (not a multiple of 3), at a batch edge (15 records per batch of 5 candidates) and just before the end. */
const CUTS = [1, 7, 15, 31, 44, 148];

const problem = sphere(DIMENSIONS);

/** The model: the sphere plus a bias that depends only on the seed, so replicates differ and the same replicate agrees across candidates. */
function noisy(
  values: Readonly<Record<string, string | number>>,
  seed: number,
): Record<string, number> {
  const base = problem.evaluate(values, seed).value ?? 0;

  return { value: base + (seed % 1000) / 1000 };
}

function options(searcher: SearcherCase, extra: Partial<SearchOptions> = {}): SearchOptions {
  return {
    space: problem.space,
    objectives: problem.objectives,
    searcher: (context) => searcher.create(context),
    evaluate: noisy,
    budget: BUDGET,
    replicates: REPLICATES,
    batchSize: BATCH,
    searchSeed: SEED,
    ...extra,
  };
}

/** Starts every item in reverse order, so completion order is the reverse of the input order; results stay aligned with the input. */
const reverseExecutor: Executor = {
  map: async <T, R>(items: readonly T[], work: (item: T) => Promise<R>): Promise<R[]> => {
    const results: R[] = [];
    await items.toReversed().reduce(async (chain, item, step) => {
      await chain;
      results[items.length - 1 - step] = await work(item);
    }, Promise.resolve());

    return results;
  },
};

describe.each(searcherCases)("runSearch with the $name searcher", (searcher) => {
  it("gives a byte-identical log for the same seed and a different one for another seed", async () => {
    const first = JSON.stringify((await runSearch(options(searcher))).log);
    const second = JSON.stringify((await runSearch(options(searcher))).log);
    const other = JSON.stringify(
      (await runSearch(options(searcher, { searchSeed: SEED + 1 }))).log,
    );
    expect(second).toBe(first);
    expect(other).not.toBe(first);
  });

  it("resumes from a prefix of its log, mid-batch and mid-replicate, to the uninterrupted result", async () => {
    const full = await runSearch(options(searcher));
    const expected = JSON.stringify(full.log);
    const outcomes = await Promise.all(
      CUTS.map(async (cut) => {
        let calls = 0;
        const resumed = await resumeFrom(
          options(searcher, {
            evaluate: (values, seed) => {
              calls += 1;

              return noisy(values, seed);
            },
          }),
          full.log.slice(0, cut),
        );

        return JSON.stringify(resumed.log) === expected && calls === full.log.length - cut
          ? undefined
          : `cut ${String(cut)}: ${String(calls)} evaluations`;
      }),
    );
    const failures = outcomes.filter((outcome) => outcome !== undefined);
    expect(failures).toEqual([]);
  });

  it("is unchanged by the order in which the executor completes the work", async () => {
    const sequential = await runSearch(options(searcher));
    const reversed = await runSearch(options(searcher, { executor: reverseExecutor }));
    expect(JSON.stringify(reversed.log)).toBe(JSON.stringify(sequential.log));
    expect(JSON.stringify(reversed.evaluations)).toBe(JSON.stringify(sequential.evaluations));
  });

  it("tells the searcher in candidate id order whatever the completion order", async () => {
    const orders: number[][] = [];
    await runSearch(
      options(searcher, {
        executor: reverseExecutor,
        searcher: (context) => {
          const inner = searcher.create(context);

          return {
            name: inner.name,
            ask: (count) => inner.ask(count),
            tell: (results: readonly Evaluation[]) => {
              orders.push(results.map((result) => result.candidate.id));
              inner.tell(results);
            },
            state: () => inner.state(),
          };
        },
      }),
    );
    const unsorted = orders.filter((ids) => ids.some((id, i) => i > 0 && id < (ids[i - 1] ?? 0)));
    expect(orders.length).toBeGreaterThan(0);
    expect(unsorted).toEqual([]);
  });

  it("shares replicate seeds between candidates and spends only the budget", async () => {
    const { log } = await runSearch(options(searcher));
    const seedsByReplicate = new Map<number, Set<number>>();
    for (const record of log) {
      const seeds = seedsByReplicate.get(record.replicate) ?? new Set<number>();
      seeds.add(record.seed);
      seedsByReplicate.set(record.replicate, seeds);
    }
    expect([...seedsByReplicate.values()].map((seeds) => seeds.size)).toEqual([1, 1, 1]);
    expect(new Set([...seedsByReplicate.values()].map((seeds) => [...seeds][0])).size).toBe(
      REPLICATES,
    );
    expect(log.length).toBeLessThanOrEqual(BUDGET);
  });

  it("restores from state() to the same continuation, through JSON", () => {
    const context = { space: problem.space, objectiveCount: 1, seed: SEED };
    const live = searcher.create(context);
    const told = (target: Readonly<ReturnType<SearcherCase["create"]>>): void => {
      const candidates = target.ask(BATCH);
      target.tell(
        candidates.map((candidate) => ({
          candidate,
          objectives: [problem.evaluate(candidate.values, 0).value ?? 0],
        })),
      );
    };
    for (let round = 0; round < 3; round++) {
      told(live);
    }
    const saved: unknown = JSON.parse(JSON.stringify(live.state()));
    const restored = searcher.create(context, saved);
    for (let round = 0; round < 4; round++) {
      told(live);
      told(restored);
    }
    expect(JSON.stringify(restored.ask(BATCH))).toBe(JSON.stringify(live.ask(BATCH)));
    expect(JSON.stringify(restored.state())).toBe(JSON.stringify(live.state()));
  });
});

describe("runSearch", () => {
  const [first] = searcherCases;
  if (first === undefined) {
    throw new Error("no searcher cases");
  }
  const random = searcherCases.find((c) => c.name === "random") ?? first;

  it("averages replicates into the objective and logs every run as plain JSON", async () => {
    const result = await runSearch(options(random, { budget: 12 }));
    expect(result.evaluations.length).toBe(4);
    const failures: string[] = [];
    for (const evaluation of result.evaluations) {
      const own = result.log.filter((r) => r.candidate.id === evaluation.candidate.id);
      const mean = own.reduce((sum, r) => sum + (r.metrics.value ?? 0), 0) / own.length;
      if (
        own.length !== REPLICATES ||
        Math.abs((evaluation.objectives[0] ?? Number.NaN) - mean) > 1e-12
      ) {
        failures.push(String(evaluation.candidate.id));
      }
    }
    expect(failures).toEqual([]);
    expect(JSON.parse(JSON.stringify(result.log))).toEqual(result.log);
  });

  it("cancels the noise two candidates share, through common random numbers", async () => {
    const result = await runSearch(options(random, { budget: 30 }));
    const gap = (replicate: number): number => {
      const metric = (id: number): number =>
        result.log.find((r) => r.candidate.id === id && r.replicate === replicate)?.metrics.value ??
        0;
      const point = (id: number): number =>
        Object.values(
          result.log.find((r) => r.candidate.id === id)?.candidate.values ?? {},
        ).reduce<number>((sum, v) => sum + (typeof v === "number" ? v * v : 0), 0);

      return metric(1) - metric(0) - (point(1) - point(0));
    };
    expect([0, 1, 2].map((r) => Math.abs(gap(r)) < 1e-9)).toEqual([true, true, true]);
  });

  it("penalises a candidate that breaks a constraint behind every feasible one", async () => {
    const result = await runSearch(
      options(random, {
        budget: 60,
        objectives: [{ name: "value", direction: "minimise", bound: 20 }],
      }),
    );
    const objective = (e: Evaluation): number => e.objectives[0] ?? 0;
    const infeasible = result.evaluations.filter((e) => objective(e) > 1e20);
    const feasible = result.evaluations.filter((e) => objective(e) <= 1e20);
    expect(infeasible.length).toBeGreaterThan(0);
    expect(feasible.length).toBeGreaterThan(0);
    expect(Math.max(...feasible.map(objective))).toBeLessThanOrEqual(21);
  });

  it("stops when the searcher has no more candidates", async () => {
    const grid = searcherCases.find((c) => c.name === "grid") ?? first;
    const result = await runSearch(options(grid, { budget: 100000, replicates: 1 }));
    expect(result.evaluations.length).toBe(4 ** DIMENSIONS);
  });

  it("rejects a log from a different search, bad budgets and bad metrics", async () => {
    const full = await runSearch(options(random));
    await expect(
      runSearch(options(random, { searchSeed: SEED + 1, log: full.log })),
    ).rejects.toThrow(/does not match/u);
    await expect(runSearch(options(random, { budget: 0 }))).rejects.toThrow(RangeError);
    await expect(runSearch(options(random, { replicates: 1.5 }))).rejects.toThrow(RangeError);
    await expect(
      runSearch(options(random, { evaluate: () => ({ value: Number.NaN }) })),
    ).rejects.toThrow(RangeError);
    await expect(runSearch(options(random, { evaluate: () => ({ other: 1 }) }))).rejects.toThrow(
      RangeError,
    );
  });

  it("awaits an asynchronous model", async () => {
    const result = await runSearch(
      options(random, {
        budget: 6,
        evaluate: async (values, seed) => Promise.resolve(noisy(values, seed)),
      }),
    );
    expect(result.log.length).toBe(6);
  });
});
