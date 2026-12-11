import { describe, expect, it } from "vitest";
import {
  objectiveValues,
  orient,
  PENALTY_OFFSET,
  validateObjectives,
  violation,
} from "../src/search/objective.ts";
import type { ObjectiveSpec } from "../src/search/objective.ts";

/** An arbitrary metric value for the orientation cases. */
const SAMPLE_METRIC = 3;
/** The bound of the minimised cost objective used by the violation cases. */
const COST_BOUND = 10;
/** A cost two over the bound. */
const COST_OVER = 12;
/** A cost within the bound. */
const COST_WITHIN = 9;
/** A yield half a unit under its bound of 2, a shortfall of 1.5. */
const YIELD_SHORT = 0.5;
/** The shortfall of `YIELD_SHORT` against a bound of 2. */
const YIELD_SHORTFALL = 1.5;
/** A yield above its bound of 2. */
const YIELD_MET = 3;
/** A far-negative yield against an unbounded objective. */
const YIELD_UNBOUNDED = -100;
/** The cost of a feasible candidate. */
const FEASIBLE_COST = 4;
/** The yield of a feasible candidate. */
const FEASIBLE_YIELD = 5;

const specs: ObjectiveSpec[] = [
  { name: "cost", direction: "minimise", bound: 10 },
  { name: "yield", direction: "maximise", bound: 2 },
];

describe("orient", () => {
  it("negates a maximised metric only", () => {
    expect(orient("minimise", SAMPLE_METRIC)).toBe(SAMPLE_METRIC);
    expect(orient("maximise", SAMPLE_METRIC)).toBe(-SAMPLE_METRIC);
  });
});

describe("violation", () => {
  it("is the distance past the bound on the wrong side only", () => {
    expect(violation({ name: "c", direction: "minimise", bound: COST_BOUND }, COST_OVER)).toBe(2);
    expect(violation({ name: "c", direction: "minimise", bound: COST_BOUND }, COST_WITHIN)).toBe(0);
    expect(violation({ name: "y", direction: "maximise", bound: 2 }, YIELD_SHORT)).toBe(
      YIELD_SHORTFALL,
    );
    expect(violation({ name: "y", direction: "maximise", bound: 2 }, YIELD_MET)).toBe(0);
    expect(violation({ name: "y", direction: "maximise" }, YIELD_UNBOUNDED)).toBe(0);
  });
});

describe("objectiveValues", () => {
  it("orients feasible candidates", () => {
    expect(objectiveValues(specs, { cost: FEASIBLE_COST, yield: FEASIBLE_YIELD })).toEqual([
      FEASIBLE_COST,
      -FEASIBLE_YIELD,
    ]);
  });

  it("penalises an infeasible candidate behind every feasible one, ordered by violation", () => {
    const small = objectiveValues(specs, { cost: 11, yield: 5 });
    const large = objectiveValues(specs, { cost: 15, yield: 5 });
    const feasible = objectiveValues(specs, { cost: 10, yield: 2 });
    expect(small).toEqual([PENALTY_OFFSET * 2, PENALTY_OFFSET * 2]);
    expect(large[0]).toBeGreaterThan(small[0] ?? 0);
    expect(feasible[0]).toBeLessThan(small[0] ?? 0);
  });

  it("rejects missing and non-finite metrics", () => {
    expect(() => objectiveValues(specs, { cost: 1 })).toThrow(RangeError);
    expect(() => objectiveValues(specs, { cost: Number.NaN, yield: 1 })).toThrow(RangeError);
    expect(() => objectiveValues(specs, { cost: 1, yield: Number.POSITIVE_INFINITY })).toThrow(
      RangeError,
    );
  });
});

describe("validateObjectives", () => {
  it("rejects none, repeated names and non-finite bounds", () => {
    expect(() => {
      validateObjectives(specs);
    }).not.toThrow();
    expect(() => {
      validateObjectives([]);
    }).toThrow(RangeError);
    expect(() => {
      validateObjectives([
        specs[0] ?? specs[1] ?? { name: "x", direction: "minimise" },
        { name: "cost", direction: "maximise" },
      ]);
    }).toThrow(RangeError);
    expect(() => {
      validateObjectives([{ name: "a", direction: "minimise", bound: Number.NaN }]);
    }).toThrow(RangeError);
  });
});
