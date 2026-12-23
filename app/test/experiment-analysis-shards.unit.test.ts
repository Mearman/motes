import {
  analyseSensitivity,
  createAnalysis,
  evaluateRun,
  mergeAnalysisLogs,
} from "@mearman/motes-wasm";
import type { EvaluationRecord } from "@mearman/motes-wasm";
import { describe, expect, it } from "vitest";
import { WHOLE } from "../src/experiments/experiment.ts";
import type { Experiment, ShardSpec } from "../src/experiments/experiment.ts";
import { jsonlText, readLog } from "../src/experiments/log-files.ts";
import { performAll } from "../src/experiments/use-experiment-run.ts";
import { libraryAnalysis, libraryRows, librarySearch } from "./support/library-experiments.ts";
import type { LibraryExperiment } from "./support/library-experiments.ts";

const BASE = "https://mearman.github.io/motes/";
/** Shard counts that split the designs below unevenly, the last more than a trajectory has points. */
const HALVES = 2;
const THIRDS = 3;
const MANY_SHARDS = 7;
const SHARD_COUNTS = [HALVES, THIRDS, MANY_SHARDS] as const;
const WORKERS = 3;

/** `motes analyse life --param size=8 --param-range density=0.1:0.6 --method <m> --objective density --replicates 2 --seed 3 --ticks 5`. */
function life(method: Experiment["sensitivity"]["method"]): LibraryExperiment {
  return {
    batchSize: 2,
    budget: 6,
    model: "life",
    objectives: [{ direction: "maximise", name: "density" }],
    ranges: { density: { max: 0.6, min: 0.1 } },
    replicates: 2,
    searcher: { name: "random" },
    seed: 3,
    sensitivity: { method, metric: "density" },
    shard: WHOLE,
    ticks: 5,
    values: { size: 8 },
  };
}

/** The records of the runs the options name, performed as the app's pool performs them (by evaluators, whichever finishes first) and put in design order as the app does. */
async function perform(
  experiment: LibraryExperiment,
  shard: ShardSpec,
): Promise<EvaluationRecord[]> {
  const search = librarySearch(experiment);
  const evaluators = Array.from({ length: WORKERS }, () => ({
    evaluate: async (run: Parameters<typeof evaluateRun>[1]) =>
      Promise.resolve(evaluateRun(search, run)),
  }));

  const records = await performAll(
    evaluators,
    createAnalysis(libraryAnalysis(experiment, shard)).runs,
    () => undefined,
  );

  return records.toSorted((a, b) => a.candidate.id - b.candidate.id || a.replicate - b.replicate);
}

describe("a sharded sensitivity analysis in the app", () => {
  it.each([
    ["morris", life({ levels: 4, name: "morris", trajectories: 3 })],
    ["sobol", life({ name: "sobol", resamples: 20, samples: 8 })],
  ] as const)(
    "merges the shards of a %s analysis into the unsharded indices",
    async (_, experiment) => {
      const whole = analyseSensitivity(libraryAnalysis(experiment, WHOLE));
      await Promise.all(
        SHARD_COUNTS.map(async (count) => {
          const shards = await Promise.all(
            Array.from({ length: count }, async (__, position) =>
              perform(experiment, { count, index: position + 1 }),
            ),
          );
          expect(shards.every((shard) => shard.length > 0)).toBe(true);
          expect(
            mergeAnalysisLogs(libraryAnalysis(experiment, WHOLE), shards.toReversed()),
          ).toEqual(whole);
          expect(() =>
            mergeAnalysisLogs(libraryAnalysis(experiment, WHOLE), shards.slice(1)),
          ).toThrow(RangeError);
        }),
      );
    },
  );

  it("writes every run of a shard as a log row with a share link that reads back to its records", async () => {
    const experiment = life({ levels: 4, name: "morris", trajectories: 3 });
    const shard = { count: 3, index: 2 };
    const records = await perform(experiment, shard);
    const rows = await libraryRows(experiment, records, BASE);
    expect(rows).toHaveLength(records.length);
    expect(rows.every((row) => row.link.startsWith(`${BASE}#/run/`))).toBe(true);
    expect(rows.every((row) => row.index % shard.count === shard.index - 1)).toBe(true);
    expect(readLog(jsonlText(rows))).toEqual(records);
  });
});
