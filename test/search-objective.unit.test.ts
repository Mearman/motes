import { describe, expect, it } from "vitest";
import {
  objectiveValues,
  orient,
  PENALTY_OFFSET,
  validateObjectives,
  violation,
} from "../src/search/objective.ts";
import type { ObjectiveSpec } from "../src/search/objective.ts";

const specs: ObjectiveSpec[] = [
  { name: "cost", direction: "minimise", bound: 10 },
  { name: "yield", direction: "maximise", bound: 2 },
];

describe("orient", () => {
  it("negates a maximised metric only", () => {
    expect(orient("minimise", 3)).toBe(3);
    expect(orient("maximise", 3)).toBe(-3);
  });
});

describe("violation", () => {
  it("is the distance past the bound on the wrong side only", () => {
    expect(violation({ name: "c", direction: "minimise", bound: 10 }, 12)).toBe(2);
    expect(violation({ name: "c", direction: "minimise", bound: 10 }, 9)).toBe(0);
    expect(violation({ name: "y", direction: "maximise", bound: 2 }, 0.5)).toBe(1.5);
    expect(violation({ name: "y", direction: "maximise", bound: 2 }, 3)).toBe(0);
    expect(violation({ name: "y", direction: "maximise" }, -100)).toBe(0);
  });
});

describe("objectiveValues", () => {
  it("orients feasible candidates", () => {
    expect(objectiveValues(specs, { cost: 4, yield: 5 })).toEqual([4, -5]);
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
