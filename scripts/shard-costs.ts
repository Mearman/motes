import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { listTests, reportedTests } from "../e2e/support/playwright-report.ts";
import {
  COST_TABLE_FILE,
  ENGINES,
  ENGINE_SHARD_GREP_INVERT,
  formatCostTable,
  isEngine,
  readCostTable,
  type CostTable,
  type Engine,
} from "../e2e/support/shard-plan.ts";

/** The shortest cost a test is given, in seconds: a test that took less is recorded as this, as the table holds only positive costs. */
const SHORTEST_SECONDS = 0.1;

/** The digits of a recorded cost: tenths of a second. */
const TENTHS = 10;

/**
 * The middle value of some numbers.
 * @param values - At least one number.
 * @returns The median.
 */
function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);

  return sorted.length % 2 === 1
    ? (sorted[middle] ?? Number.NaN)
    : ((sorted[middle - 1] ?? Number.NaN) + (sorted[middle] ?? Number.NaN)) / 2;
}

/**
 * Collects what each test took in each engine across the reports.
 * @param files - The JSON reports of sharded runs (`test-results/playwright.json`).
 * @returns The seconds of every attempt, by test key and engine.
 */
function measure(files: readonly string[]): ReadonlyMap<string, ReadonlyMap<Engine, number[]>> {
  const samples = new Map<string, Map<Engine, number[]>>();
  for (const file of files) {
    for (const test of reportedTests(JSON.parse(readFileSync(file, "utf8")))) {
      if (!isEngine(test.project) || test.seconds.length === 0) {
        continue;
      }
      const byEngine = samples.get(test.key) ?? new Map<Engine, number[]>();
      byEngine.set(test.project, [...(byEngine.get(test.project) ?? []), ...test.seconds]);
      samples.set(test.key, byEngine);
    }
  }

  return samples;
}

/**
 * Each engine's share of the table's total cost, which a test measured in some engines only takes the others' costs by.
 * @param table - The costs recorded so far.
 * @returns How much more an engine costs than the first engine over the whole table.
 */
function engineRatios(table: CostTable): Readonly<Record<Engine, number>> {
  const totals = { chromium: 0, firefox: 0, webkit: 0 };
  for (const cost of table.values()) {
    for (const engine of ENGINES) {
      totals[engine] += cost[engine];
    }
  }

  return {
    chromium: 1,
    firefox: totals.firefox / totals.chromium,
    webkit: totals.webkit / totals.chromium,
  };
}

/**
 * Rewrites the table of test costs from the shard reports of CI runs.
 *
 * Usage: `node scripts/shard-costs.ts [report.json ...]`, where each report is a run's `test-results/playwright.json` (the `shard-timings-*` artifacts of a run). A test's cost in an engine becomes the median of its attempts across the reports, and a test the reports do not cover keeps its recorded cost; a test the reports cover in some engines only takes the others' from the engines' ratio over the table. Entries of tests the suite no longer has are dropped. With no report it only drops and checks, so run it after removing a test.
 *
 * Exits non-zero naming each test that has no cost in any engine, when a new test needs a report that ran it.
 */
const root = join(import.meta.dirname, "..");
const suite = new Set(
  listTests(root, ["--grep-invert", ENGINE_SHARD_GREP_INVERT]).map((test) => test.key),
);
const recorded = readCostTable();
const ratios = engineRatios(recorded);
const measured = measure(process.argv.slice(2));
const next = new Map<string, Record<Engine, number>>();
const unknown: string[] = [];
for (const key of [...suite].sort()) {
  const known = recorded.get(key);
  const samples = measured.get(key);
  const fresh = (engine: Engine): number | undefined => {
    const values = samples?.get(engine);

    return values === undefined ? undefined : median(values);
  };
  const base = ENGINES.map((engine) => {
    const value = fresh(engine) ?? known?.[engine];

    return value === undefined ? undefined : value / ratios[engine];
  }).filter((value) => value !== undefined);
  if (base.length === 0) {
    unknown.push(key);
    continue;
  }
  const level = median(base);
  const cost = (engine: Engine): number => {
    const value = fresh(engine) ?? known?.[engine] ?? level * ratios[engine];

    return Math.max(SHORTEST_SECONDS, Math.round(value * TENTHS) / TENTHS);
  };
  next.set(key, { chromium: cost("chromium"), firefox: cost("firefox"), webkit: cost("webkit") });
}
if (unknown.length > 0) {
  console.error(
    `${String(unknown.length)} test(s) have no cost in the table or the reports: pass a report of a run that ran them`,
  );
  for (const key of unknown) {
    console.error(`  ${key}`);
  }
  process.exitCode = 1;
} else {
  writeFileSync(COST_TABLE_FILE, formatCostTable(next));
  console.log(`${String(next.size)} tests costed in ${COST_TABLE_FILE}`);
}
