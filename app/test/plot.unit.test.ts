import { describe, expect, it } from "vitest";
import { plotLines } from "../src/plot.ts";
import cases from "./plot-cases.json" with { type: "json" };
import { budgetFor } from "../../test/support/test-budget.ts";

const BOX = { height: 10, width: 100 };
const { counts: COUNTS, flat: FLAT, flatTicks: FLAT_TICKS, ratio: RATIO, ticks: TICKS } = cases;
const COUNT_LOW = 100;
const COUNT_HIGH = 300;
/** What plotting one point costs on an idle host in milliseconds, taken as the slowest of repeated runs there. */
const MS_PER_POINT = 2;

describe("metric plots", () => {
  it(
    "scales each metric to the box on its own",
    { timeout: budgetFor(TICKS.length, MS_PER_POINT) },
    () => {
      const [counts, ratio] = plotLines(TICKS, { counts: COUNTS, ratio: RATIO }, BOX);
      expect(counts?.points).toBe("0.0,10.0 50.0,0.0 100.0,5.0");
      expect(ratio?.points).toBe("0.0,10.0 50.0,0.0 100.0,5.0");
      expect([counts?.low, counts?.high]).toEqual([COUNT_LOW, COUNT_HIGH]);
    },
  );

  it(
    "draws a metric that never changes through the middle",
    { timeout: budgetFor(FLAT_TICKS.length, MS_PER_POINT) },
    () => {
      const [flat] = plotLines(FLAT_TICKS, { flat: FLAT }, BOX);
      expect(flat?.points).toBe("0.0,5.0 100.0,5.0");
    },
  );
});
