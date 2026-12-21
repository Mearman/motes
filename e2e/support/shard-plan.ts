import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

/** The browser engines the checks run in, in the order the table of costs lists them. */
export const ENGINES = ["chromium", "firefox", "webkit"] as const;

export type Engine = (typeof ENGINES)[number];

/**
 * Whether a project's name is one of the browser engines.
 * @param name - A project's name.
 * @returns Whether it is an engine, with the type narrowed to it.
 */
export function isEngine(name: string): name is Engine {
  return ENGINES.some((engine) => engine === name);
}

/** The tests the checks of each engine's shards leave out because jobs of their own run them: the cross-engine links, the every-model check and the plot label check. The workflow's `--grep-invert` is this pattern, and the table of costs holds exactly the tests that remain. */
export const ENGINE_SHARD_GREP_INVERT = "@cross-engine|@every-model|@plot-labels";

/** The environment variable that makes a sharded run split its tests by cost (`cost-sharding-reporter.ts`) instead of by Playwright's own contiguous ranges. */
export const BALANCE_SHARDS_ENV = "MOTES_BALANCE_SHARDS";

/** The table of what each test costs in each engine, as the seconds one attempt took in a CI shard. */
export const COST_TABLE_FILE = join(import.meta.dirname, "shard-costs.json");

const COST = z.number().positive();

const TABLE = z.record(
  z.string(),
  z.object({ chromium: COST, firefox: COST, webkit: COST }).strict(),
);

/** What each test costs, in seconds, in each engine, by the test's key (`testKey`). */
export type CostTable = ReadonlyMap<string, Readonly<Record<Engine, number>>>;

/**
 * Reads the table of test costs.
 * @param file - The table's file.
 * @returns Each test's cost in each engine.
 * @throws Error when the file is not a table of positive costs in each engine.
 */
export function readCostTable(file: string = COST_TABLE_FILE): CostTable {
  return parseCostTable(readFileSync(file, "utf8"));
}

/**
 * Parses the text of a table of test costs.
 * @param text - The file's text.
 * @returns Each test's cost in each engine.
 * @throws Error when the text is not a table of positive costs in each engine.
 */
export function parseCostTable(text: string): CostTable {
  return new Map(Object.entries(TABLE.parse(JSON.parse(text))));
}

/**
 * Writes a table as the file stores it, in the repository's canonical form for JSON (sorted keys, two-space indent), so that a change to one test's cost, or a test added or removed, changes only that test's lines.
 * @param table - Each test's cost in each engine.
 * @returns The file's text.
 */
export function formatCostTable(table: CostTable): string {
  const sorted = [...table].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

  return `${JSON.stringify(Object.fromEntries(sorted), null, 2)}\n`;
}

/**
 * Looks one test's cost up.
 * @param table - Each test's cost in each engine.
 * @param key - The test's key.
 * @param engine - The engine the test runs in.
 * @returns The cost in seconds.
 * @throws Error when the table has no entry for the test, so a test the table does not know is never given a guessed cost.
 */
export function costOf(table: CostTable, key: string, engine: Engine): number {
  const cost = table.get(key);
  if (cost === undefined) {
    throw new Error(
      `no cost for the test "${key}": run \`pnpm shard-costs\` with the shard reports of a CI run, which adds it`,
    );
  }

  return cost[engine];
}

/**
 * The most any test in the table costs in an engine, which a test the table does not know yet is placed by, so that a shard is never planned lighter than it can be and a change that adds a test still runs every shard and produces the reports that cost it.
 * @param table - Each test's cost in each engine.
 * @param engine - The engine.
 * @returns The cost in seconds.
 */
export function costliestOf(table: CostTable, engine: Engine): number {
  return Math.max(...[...table.values()].map((cost) => cost[engine]));
}

/** One test to place in a shard. */
export interface Costed {
  /** The test's key, unique among the tests placed together. */
  readonly key: string;
  /** What the test costs, in seconds. */
  readonly seconds: number;
}

/** What one shard of a plan holds. */
export interface Shard {
  /** The keys of the tests in the shard. */
  readonly keys: readonly string[];
  /** The costs of the shard's tests added up, in seconds. */
  readonly seconds: number;
  /** The cost of the shard's costliest test, in seconds. */
  readonly longest: number;
}

/**
 * Divides tests over a number of shards so that their costs add up to nearly the same in each: the costliest test not yet placed goes to the shard with the least so far, and equal costs and equal totals are settled by key and by shard number, so the plan is the same wherever it is made. Every test lands in exactly one shard.
 * @param tests - The tests to place, with their costs.
 * @param count - The number of shards.
 * @returns The shards, the first being shard 1.
 * @throws Error when the count is not a positive integer or two tests share a key.
 */
export function planShards(tests: readonly Costed[], count: number): readonly Shard[] {
  if (!Number.isInteger(count) || count < 1) {
    throw new Error(`a plan needs a positive whole number of shards, not ${String(count)}`);
  }
  const keys = new Set<string>();
  for (const { key } of tests) {
    if (keys.has(key)) {
      throw new Error(`two tests share the key "${key}"`);
    }
    keys.add(key);
  }
  const shards = Array.from(
    { length: count },
    (): { keys: string[]; longest: number; seconds: number } => ({
      keys: [],
      longest: 0,
      seconds: 0,
    }),
  );
  const costliestFirst = [...tests].sort(
    (a, b) => b.seconds - a.seconds || (a.key < b.key ? -1 : 1),
  );
  for (const test of costliestFirst) {
    const target = shards.reduce((least, shard) => (shard.seconds < least.seconds ? shard : least));
    target.keys.push(test.key);
    target.seconds += test.seconds;
    target.longest = Math.max(target.longest, test.seconds);
  }

  return shards;
}
