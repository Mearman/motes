import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { analyseShard, recordLink, recordLinks, runSearch, shareLink } from "@mearman/motes-wasm";
import type { AnalysisOptions, SearchOptions, Values } from "@mearman/motes-wasm";
import { msPerTick } from "../../../test/support/model-costs.ts";
import { budgetFor } from "../../../test/support/test-budget.ts";

const ROOT = join(import.meta.dirname, "..", "..", "..");
const COMMAND_LOGS = join(ROOT, "app", "test", "fixtures", "cli");
/** The registered models, each at its defaults in the reference, with the runs after them. */
const MODEL_RUNS = 35;
/** The searches whose logs the command line wrote for the app. */
const COMMAND_SEARCHES = 3;
const SEED = 7;
const TICK = 50;
const SIZE = 16;
/** The ticks each run of the analysis below lasts. */
const ANALYSIS_TICKS = 5;
/** The Morris trajectories of the analysis below, over its one varied parameter. */
const ANALYSIS_TRAJECTORIES = 2;
/** The runs of that analysis's whole design, two a trajectory: more than its shard runs, so a budget from it covers the shard. */
const ANALYSIS_RUNS = ANALYSIS_TRAJECTORIES * 2;

/** A link the web app's encoder wrote, with the run it opens. */
interface ReferenceCase {
  readonly name: string;
  readonly fromModel: boolean;
  readonly model: string;
  readonly seed: number;
  readonly tick: number;
  readonly values: Values;
  readonly fragment: string;
}

/** A search behind a log `motes search` wrote for the app, as the options a binding takes. */
interface CommandSearch {
  readonly log: string;
  readonly baseUrl?: string;
  readonly options: SearchOptions;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isValues(value: unknown): value is Values {
  return (
    isRecord(value) &&
    Object.values(value).every((entry) => typeof entry === "number" || typeof entry === "string")
  );
}

function isReferenceCase(value: unknown): value is ReferenceCase {
  return (
    isRecord(value) &&
    typeof value.name === "string" &&
    typeof value.fromModel === "boolean" &&
    typeof value.model === "string" &&
    typeof value.seed === "number" &&
    typeof value.tick === "number" &&
    isValues(value.values) &&
    typeof value.fragment === "string"
  );
}

/** Whether a value has the members every search over a registered model needs; the engine checks the rest when it runs the search. */
function isModelSearchOptions(value: unknown): value is SearchOptions {
  return (
    isRecord(value) &&
    typeof value.model === "string" &&
    Array.isArray(value.objectives) &&
    isRecord(value.searcher) &&
    typeof value.budget === "number" &&
    typeof value.seed === "number"
  );
}

function isCommandSearch(value: unknown): value is CommandSearch {
  return (
    isRecord(value) &&
    typeof value.log === "string" &&
    (value.baseUrl === undefined || typeof value.baseUrl === "string") &&
    isModelSearchOptions(value.options)
  );
}

function readList<T>(path: string, isEntry: (value: unknown) => value is T): readonly T[] {
  const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
  if (!Array.isArray(parsed) || !parsed.every(isEntry)) {
    throw new TypeError(`${path} is malformed`);
  }

  return parsed;
}

const reference = readList(
  join(ROOT, "crates", "motes-cli", "tests", "fixtures", "link-reference.json"),
  isReferenceCase,
);
const searches = readList(join(COMMAND_LOGS, "searches.json"), isCommandSearch);

function writtenLinks(log: string): readonly string[] {
  return readFileSync(join(COMMAND_LOGS, log), "utf8")
    .trimEnd()
    .split("\n")
    .map((line) => {
      const row: unknown = JSON.parse(line);
      if (!isRecord(row) || typeof row.link !== "string") {
        throw new TypeError(`${log} has a row without a link`);
      }

      return row.link;
    });
}

describe("share links", () => {
  test("a model run's link is the one motes link prints", () => {
    const runs = reference.filter((entry) => entry.fromModel);
    expect(runs.length).toBeGreaterThan(MODEL_RUNS);
    for (const run of runs) {
      const { model, seed, tick, values } = run;
      expect(shareLink({ model, seed, tick, values }), run.name).toBe(`#/run/${run.fragment}`);
      const base = "https://example.org/motes/";
      expect(shareLink({ model, seed, tick, values }, base)).toBe(`${base}#/run/${run.fragment}`);
    }
  });

  test("chosen values are taken over the defaults", () => {
    const run = { model: "life", seed: SEED, tick: TICK };
    expect(shareLink({ ...run, values: { size: SIZE } })).toBe(
      shareLink({ ...run, values: { density: 0.3, size: SIZE } }),
    );
    expect(() => shareLink({ ...run, model: "no-such-model", values: {} })).toThrow(RangeError);
    expect(() => shareLink({ ...run, values: { nothing: 1 } })).toThrow(/no parameter nothing/u);
  });

  test("every record of a search links as motes search wrote it", () => {
    expect(searches).toHaveLength(COMMAND_SEARCHES);
    for (const search of searches) {
      const { log } = runSearch(search.options);
      const written = writtenLinks(search.log);
      expect(written.length).toBeGreaterThan(0);
      expect(recordLinks(search.options, log, search.baseUrl)).toStrictEqual(written);
      expect(log.map((record) => recordLink(search.options, record, search.baseUrl))).toStrictEqual(
        written,
      );
    }
  });

  test(
    "every run of an analysis shard links to its own values and seed",
    { timeout: budgetFor(ANALYSIS_RUNS * ANALYSIS_TICKS, msPerTick("life")) },
    () => {
      const options: AnalysisOptions = {
        method: { levels: 4, name: "morris", trajectories: ANALYSIS_TRAJECTORIES },
        metric: "density",
        model: "life",
        ranges: { density: { max: 0.6, min: 0.1 } },
        seed: 4,
        shard: { count: 3, index: 2 },
        ticks: ANALYSIS_TICKS,
        values: { size: 8 },
      };
      const records = analyseShard(options);
      expect(records.length).toBeGreaterThan(0);
      const links = recordLinks(options, records);
      for (const [index, record] of records.entries()) {
        expect(links[index]).toBe(
          shareLink({
            model: "life",
            seed: record.seed,
            tick: ANALYSIS_TICKS,
            values: { size: 8, ...record.candidate.values },
          }),
        );
      }
    },
  );

  test("a search over a space has no links", () => {
    const options: SearchOptions = {
      budget: 1,
      objectives: [{ direction: "minimise", name: "x" }],
      searcher: { name: "random" },
      seed: 1,
      space: { x: { kind: "real", max: 1, min: 0 } },
    };
    expect(() => recordLinks(options, [])).toThrow(/no model/u);
  });
});
