import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { recordLink, recordLinks, runSearch, shareLink } from "../src/search/index.ts";
import type { SearchOptions } from "../src/search/index.ts";

/** `motes search life --param size=8 --param-range density=0.1:0.6 --searcher random --objective density:max --budget 6 --replicates 2 --seed 3 --ticks 5 --batch-size 2 --base-url https://mearman.github.io/motes/`, whose log the app keeps. */
const LIFE: SearchOptions = {
  batchSize: 2,
  budget: 6,
  model: "life",
  objectives: [{ direction: "maximise", name: "density" }],
  ranges: { density: { max: 0.6, min: 0.1 } },
  replicates: 2,
  searcher: { name: "random" },
  seed: 3,
  ticks: 5,
  values: { size: 8 },
};
const BASE = "https://mearman.github.io/motes/";
const SEED = 7;
const TICK = 50;
const LOG = join(import.meta.dirname, "..", "app", "test", "fixtures", "cli", "life.jsonl");

function writtenLinks(): readonly string[] {
  return readFileSync(LOG, "utf8")
    .trimEnd()
    .split("\n")
    .map((line) => {
      const row: unknown = JSON.parse(line);
      if (
        typeof row !== "object" ||
        row === null ||
        !("link" in row) ||
        typeof row.link !== "string"
      ) {
        throw new TypeError("a row of life.jsonl has no link");
      }

      return row.link;
    });
}

describe("the search facade's share links", () => {
  test("every row of a search links as motes search wrote it", () => {
    const { log } = runSearch(LIFE);
    const written = writtenLinks();
    expect(written).toHaveLength(log.length);
    expect(recordLinks(LIFE, log, BASE)).toStrictEqual(written);
    expect(log.map((record) => recordLink(LIFE, record, BASE))).toStrictEqual(written);
  });

  test("a model run's link is the one motes link prints", () => {
    // `motes link life --seed 7 --tick 50`, as the command line's README shows it.
    expect(shareLink({ model: "life", seed: SEED, tick: TICK, values: {} })).toBe(
      "#/run/3.eyJtIjoibGlmZSIsInAiOnsiZGVuc2l0eSI6MC4zLCJzaXplIjo0OH0sInMiOjcsInQiOjUwLCJ2Ijp7ImEiOlswLDFdLCJmIjpbMjQsMjRdLCJsIjowfX0",
    );
  });
});
