import { describe, expect, test } from "vitest";
import { createCubicLattice, createWorld } from "@mearman/motes-wasm";
import type { SystemSpec } from "@mearman/motes-wasm";
import * as api from "@mearman/motes-wasm/model";
import { readTable } from "./support/model-table.ts";
import type { WorkRow } from "./support/model-table.ts";
import { CELLS, SALT, SEED, declare } from "./support/model-probe.ts";

const table = readTable();
const BUDGET = table.constants["module.TICK_WORK_BUDGET"] ?? Number.NaN;
const MESSAGE = `a tick ran past its work budget of ${String(BUDGET)} steps`;
/** The most elements one `range` call makes while a tick's budget is being used up: a million, so the array stays small. */
const CHUNK = 1_048_576;
const FIRST = 0;
const NONE = 0;
const ONE = 1;
const HALF = 2;
/** The side and the rules of the world whose visits reach the budget: 256 by 256 cells visited by 256 rules is the budget exactly. */
const SIDE = 256;
const RULES = 256;

/**
 * Spends steps of the running tick's budget with calls of `range`, whose cost is its count.
 * @param steps - How many to spend.
 */
function spend(steps: number): void {
  for (let left = steps; left > NONE; left -= CHUNK) {
    api.range(Math.min(CHUNK, left));
  }
}

/**
 * Calls a member with the size its row names, once.
 * @param row - The member's row.
 */
function call(row: WorkRow): void {
  const list = Array.from({ length: row.size }, () => ONE);
  switch (row.typescript) {
    case "attempts": {
      let passes = NONE;
      for (const pass of api.attempts(row.size, () => passes >= row.size)) {
        passes = pass + ONE;
      }
      break;
    }
    case "range":
      api.range(row.size);
      break;
    case "ascending":
      api.ascending(list);
      break;
    case "withAppended":
      api.withAppended(list, ONE);
      break;
    case "withItemAt":
      api.withItemAt(list, FIRST, ONE);
      break;
    case "takeFirst":
      api.takeFirst(list, row.size);
      break;
    case "includesValue":
      api.includesValue(list, HALF);
      break;
    case "without":
      api.without(list, list.slice(FIRST, row.size / HALF));
      break;
    default:
      throw new Error(`the table has no call for ${row.typescript}`);
  }
}

/**
 * Runs a body as a metric, which is one tick's budget.
 * @param body - What the metric does.
 */
function inAMetric(body: () => void): void {
  const { m } = declare();
  m.metric("work", () => {
    body();

    return NONE;
  });
  m.build(SEED).metrics();
}

/**
 * The error a body raises.
 * @param body - What to run.
 * @returns The error, or undefined when it raises none.
 */
function raised(body: () => void): unknown {
  try {
    body();
  } catch (error) {
    return error;
  }

  return undefined;
}

describe("the work budget of a tick", () => {
  test("every row of the table names a member the API has", () => {
    expect(table.work.length).toBeGreaterThan(NONE);
    for (const row of table.work) {
      expect(typeof Reflect.get(api, row.typescript), row.typescript).toBe("function");
    }
  });

  describe.each(table.work)("$typescript", (row) => {
    test("a tick that ends exactly on the budget runs", () => {
      expect(
        raised(() => {
          inAMetric(() => {
            spend(BUDGET - row.steps);
            call(row);
          });
        }),
      ).toBeUndefined();
    });

    test("a tick one step past the budget fails with the budget's message", () => {
      const error = raised(() => {
        inAMetric(() => {
          spend(BUDGET - row.steps + ONE);
          call(row);
        });
      });
      expect(error).toBeInstanceOf(RangeError);
      expect(error instanceof Error ? error.message : "").toBe(MESSAGE);
    });
  });

  test("each metric reading, the setup and each tick has a budget of its own", () => {
    const { m } = declare();
    m.setup(SALT, () => {
      spend(BUDGET);
    });
    m.metric("work", () => {
      spend(BUDGET);

      return NONE;
    });
    const world = m.build(SEED);
    world.metrics();
    world.metrics();
  });

  test("the visits of a rule add up within a tick and start again with the next", () => {
    const share = BUDGET / CELLS;
    const within = declare();
    within.m.rule("spend", within.cell, "synchronous", () => {
      spend(share);
    });
    within.m.build(SEED).step(HALF);
    const past = declare();
    past.m.rule("spend", past.cell, "synchronous", () => {
      spend(share + ONE);
    });
    const error = raised(() => {
      past.m.build(SEED).step();
    });
    expect(error).toBeInstanceOf(RangeError);
    expect(error instanceof Error ? error.message : "").toBe(MESSAGE);
  });

  test("the helpers spend nothing outside a rule, a setup and a metric", () => {
    expect(api.range(CHUNK)).toHaveLength(CHUNK);
    expect(api.ascending([HALF, ONE])).toStrictEqual([ONE, HALF]);
  });

  test("the engine counts the motes its rules visit, and a tick of exactly the budget runs", () => {
    const systems = (count: number): SystemSpec[] =>
      Array.from({ length: count }, (_unused, index) => ({
        kind: "cell",
        mode: "synchronous",
        name: `visit${String(index)}`,
        run: () => undefined,
      }));
    const world = (count: number): ReturnType<typeof createWorld> =>
      createWorld({
        kinds: [{ anchored: true, fields: {}, name: "cell" }],
        seed: ONE,
        space: createCubicLattice(
          [
            { size: SIDE, wrap: true },
            { size: SIDE, wrap: true },
          ],
          "moore",
        ),
        systems: systems(count),
      });
    const atCeiling = world(RULES);
    atCeiling.step();
    expect(atCeiling.tick).toBe(ONE);
    const past = world(RULES + ONE);
    const error = raised(() => {
      past.step();
    });
    expect(error).toBeInstanceOf(RangeError);
    expect(error instanceof Error ? error.message : "").toBe(MESSAGE);
  });
});
