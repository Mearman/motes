import { describe, expect, it } from "vitest";
import { testKey } from "../e2e/support/playwright-report.ts";
import {
  costOf,
  formatCostTable,
  planShards,
  type CostTable,
  type Costed,
} from "../e2e/support/shard-plan.ts";

/** The shards most plans below divide their tests over. */
const SHARDS = 4;

/** The step between the costs of neighbouring tests and the number of distinct costs, which make a spread of costs where no two neighbours are alike. */
const STRIDE = 7;
const SPAN = 23;

/** A cost that dwarfs the cheap tests', and one that is cheap beside it. */
const COSTLY = 30;
const CHEAP = 1;

/**
 * Tests named by position, with costs of a fixed spread.
 * @param count - How many tests.
 * @returns The tests with their costs.
 */
function spread(count: number): readonly Costed[] {
  return Array.from({ length: count }, (_, index) => ({
    key: `test ${String(index)}`,
    seconds: CHEAP + ((index * STRIDE) % SPAN),
  }));
}

describe("dividing tests over shards by cost", () => {
  const tests = spread(SPAN * SHARDS);

  it("places every test in exactly one shard", () => {
    const shards = planShards(tests, SHARDS);
    expect(shards.flatMap((shard) => shard.keys).sort()).toEqual(
      tests.map((test) => test.key).sort(),
    );
  });

  it("makes the same plan wherever it is made, whatever order the tests arrive in", () => {
    expect(planShards([...tests].reverse(), SHARDS)).toEqual(planShards(tests, SHARDS));
  });

  it("keeps the shards' totals within the cost of the costliest test of each other", () => {
    const totals = planShards(tests, SHARDS).map((shard) => shard.seconds);
    const longest = Math.max(...tests.map((test) => test.seconds));
    expect(Math.max(...totals) - Math.min(...totals)).toBeLessThanOrEqual(longest);
  });

  it("splits costly tests that sit together apart, as a split into ranges of equal numbers would not", () => {
    const together: readonly Costed[] = [
      ...Array.from({ length: SHARDS }, (_, index) => ({
        key: `costly ${String(index)}`,
        seconds: COSTLY,
      })),
      ...Array.from({ length: SHARDS }, (_, index) => ({
        key: `cheap ${String(index)}`,
        seconds: CHEAP,
      })),
    ];
    expect(planShards(together, SHARDS).map((shard) => shard.longest)).toEqual(
      Array.from({ length: SHARDS }, () => COSTLY),
    );
  });

  it("reports each shard's total and its costliest test", () => {
    const [only] = planShards(
      [
        { key: "a", seconds: CHEAP },
        { key: "b", seconds: COSTLY },
      ],
      1,
    );
    expect(only?.seconds).toBe(CHEAP + COSTLY);
    expect(only?.longest).toBe(COSTLY);
  });

  it("leaves a shard empty when there are fewer tests than shards", () => {
    expect(planShards(spread(1), SHARDS).map((shard) => shard.keys.length)).toEqual([
      1,
      ...Array.from({ length: SHARDS - 1 }, () => 0),
    ]);
  });

  it("refuses a count that is not a positive whole number and two tests of one key", () => {
    expect(() => planShards(tests, 0)).toThrow(/positive whole number/u);
    expect(() => planShards(tests, SHARDS + CHEAP / SPAN)).toThrow(/positive whole number/u);
    expect(() =>
      planShards(
        [
          { key: "a", seconds: CHEAP },
          { key: "a", seconds: COSTLY },
        ],
        SHARDS,
      ),
    ).toThrow(/share the key/u);
  });
});

describe("the table of test costs", () => {
  const COSTS = { chromium: CHEAP, firefox: CHEAP + CHEAP, webkit: COSTLY };
  const table: CostTable = new Map([["file.e2e.spec.ts › a test", COSTS]]);

  it("gives a test's cost in an engine and refuses a test it does not hold, naming the command that adds it", () => {
    expect(costOf(table, "file.e2e.spec.ts › a test", "webkit")).toBe(COSTLY);
    expect(() => costOf(table, "file.e2e.spec.ts › new", "webkit")).toThrow(/pnpm shard-costs/u);
  });

  it("is stored in the canonical form of JSON, with the costs of each test under its key", () => {
    expect(JSON.parse(formatCostTable(table))).toEqual({ "file.e2e.spec.ts › a test": COSTS });
    expect(formatCostTable(table)).toBe(`${JSON.stringify(Object.fromEntries(table), null, 2)}\n`);
  });

  it("names a test by its file, the suites around it and its title", () => {
    expect(testKey(["file.e2e.spec.ts", "a suite", "a test"])).toBe(
      "file.e2e.spec.ts › a suite › a test",
    );
  });
});
