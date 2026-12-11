import { describe, expect, it } from "vitest";
import type { ParameterSpec } from "@mearman/motes/search";
import { formatValue, positionOf, valueAt } from "../src/parameter-control.ts";

const LINEAR: ParameterSpec = { kind: "real", max: 1, min: 0 };
const LOGARITHMIC: ParameterSpec = { kind: "real", max: 100, min: 0.01, scale: "log" };
const INTEGER: ParameterSpec = { kind: "integer", max: 256, min: 8 };
const WIDE: ParameterSpec = { kind: "real", max: 1000, min: 0 };
const WITH_UNIT: ParameterSpec = { kind: "real", max: 1, min: 0, unit: "m/s" };
const CHOICE: ParameterSpec = { choices: ["a", "b"], kind: "choice" };
const QUARTER = 0.25;
const HALF = 0.5;
const ODD_POSITION = 0.123456;
const ODD_VALUE = 123.5;
const INTEGER_MIDDLE = 132;
const INTEGER_TOP = 256;
const INTEGER_BOTTOM = 8;
const LOG_TOP = 100;
const GEOMETRIC_MEAN = 1;
const DIGITS = 3;
const EXACT_DIGITS = 6;
const DEFAULT_INTEGER = 48;

describe("parameter sliders", () => {
  it("places linear and integer values and reads them back", () => {
    expect(positionOf(LINEAR, QUARTER)).toBeCloseTo(QUARTER, EXACT_DIGITS);
    expect(valueAt(LINEAR, QUARTER)).toBeCloseTo(QUARTER, EXACT_DIGITS);
    expect(positionOf(INTEGER, INTEGER_TOP)).toBe(1);
    expect(positionOf(INTEGER, INTEGER_BOTTOM)).toBe(0);
  });

  it("respects a logarithmic scale: the middle of the slider is the geometric mean", () => {
    expect(valueAt(LOGARITHMIC, HALF)).toBeCloseTo(GEOMETRIC_MEAN, DIGITS);
    expect(positionOf(LOGARITHMIC, GEOMETRIC_MEAN)).toBeCloseTo(HALF, DIGITS);
    expect(valueAt(LOGARITHMIC, 1)).toBeCloseTo(LOG_TOP, DIGITS);
  });

  it("keeps a chosen real within its bounds and to a few digits, and rounds an integer", () => {
    expect(valueAt(LINEAR, 0)).toBe(0);
    expect(valueAt(LINEAR, 1)).toBe(1);
    expect(valueAt(WIDE, ODD_POSITION)).toBe(ODD_VALUE);
    expect(valueAt(INTEGER, HALF)).toBe(INTEGER_MIDDLE);
  });

  it("formats values with their units", () => {
    expect(formatValue(WITH_UNIT, HALF)).toBe("0.5 m/s");
    expect(formatValue(INTEGER, DEFAULT_INTEGER)).toBe("48");
    expect(formatValue(CHOICE, "b")).toBe("b");
  });
});
