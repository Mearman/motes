import { readFile } from "node:fs/promises";
import type { FullConfig, Reporter, Suite, TestCase, TestRun } from "@playwright/test/reporter";
import { testKey } from "./playwright-report.ts";
import {
  BALANCE_SHARDS_ENV,
  COST_TABLE_FILE,
  costliestOf,
  isEngine,
  parseCostTable,
  planShards,
  type CostTable,
  type Engine,
} from "./shard-plan.ts";

/** The shard a run takes, counted from one, and how many shards there are. */
type ShardSetting = Readonly<NonNullable<FullConfig["shard"]>>;

/** What Playwright hands a reporter before it divides the tests of a run: the resolved configuration, the root suite holding every test of the run, and the run's controls. */
interface PreprocessParams {
  readonly config: FullConfig;
  readonly suite: Suite;
  readonly testRun: TestRun;
}

/**
 * Names a test as the table of costs does: its file relative to the test directory, then the titles of the suites around it and its own.
 * @param test - A test of the run.
 * @returns The test's key.
 */
function keyOf(test: TestCase): string {
  // The title path starts with the root's empty title and the project's name.
  return testKey(test.titlePath().slice(2));
}

/**
 * Chooses the tests of one project that belong to a shard.
 * @param tests - The tests of the project, all of them before sharding.
 * @param engine - The project, which is the engine they run in.
 * @param shard - The shard to choose.
 * @param costs - What each test costs.
 * @returns The keys of the tests the plan puts in the shard; a test the table lacks counts as the costliest the table holds, and `test/browser-shards.unit.test.ts` is what fails for it.
 */
function keysInShard(
  tests: readonly TestCase[],
  engine: Engine,
  shard: ShardSetting,
  costs: CostTable,
): ReadonlySet<string> {
  const plan = planShards(
    tests.map((test) => ({
      key: keyOf(test),
      seconds: costs.get(keyOf(test))?.[engine] ?? costliestOf(costs, engine),
    })),
    shard.total,
  );

  return new Set(plan[shard.current - 1]?.keys);
}

/**
 * Splits a sharded run by what each test costs, in place of Playwright's own split into contiguous ranges of equal numbers of tests, which puts the costliest checks in one shard when they sit together in the file order.
 *
 * It acts only when the run is sharded (`--shard`) and `MOTES_BALANCE_SHARDS=1` is set. Each project's tests are divided by `planShards` over the costs in `shard-costs.json`, the plan the workflow guard (`test/browser-shards.unit.test.ts`) measures each shard's work by, and the tests outside the shard are excluded, so they appear in no report. A project that is not an engine fails the run before any test starts.
 */
export default class CostShardingReporter implements Reporter {
  /**
   * Keeps the tests the plan puts in this shard and drops the others, when the run is sharded and asks for it.
   * @param params - Playwright's resolved configuration, which names the shard, the root suite of every test of the run before sharding, and the run's controls.
   */
  async preprocess(params: PreprocessParams): Promise<void> {
    const { config, suite, testRun } = params;
    if (process.env[BALANCE_SHARDS_ENV] !== "1" || config.shard === null) {
      return;
    }
    testRun.skipSharding();
    const costs = parseCostTable(await readFile(COST_TABLE_FILE, "utf8"));
    const projects = new Map<string, TestCase[]>();
    for (const test of suite.allTests()) {
      const name = test.parent.project()?.name ?? "";
      projects.set(name, [...(projects.get(name) ?? []), test]);
    }
    for (const [name, tests] of projects) {
      if (!isEngine(name)) {
        throw new Error(`"${name}" is not a browser engine, so its tests have no costs`);
      }
      const mine = keysInShard(tests, name, config.shard, costs);
      for (const test of tests) {
        if (!mine.has(keyOf(test))) {
          testRun.exclude(test);
        }
      }
    }
  }

  /**
   * Declares that this reporter writes nothing, so Playwright keeps its own output.
   * @returns False.
   */
  printsToStdio(): boolean {
    return false;
  }
}
