import { describe, expect, it } from "vitest";
import type { ParameterSpec } from "@mearman/motes-wasm";
import {
  formatValue,
  positionOf,
  sliderAxis,
  sliderNumber,
  SLIDER_STEPS,
  valueAt,
  valueOfSlider,
} from "../src/parameter-control.ts";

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
/** An integer parameter with a handful of values, such as the number of dimensions of a space. */
const FEW: ParameterSpec = { kind: "integer", max: 4, min: 1 };
/** An integer parameter that has only one value. */
const SINGLE_VALUE = 5;
const SINGLE: ParameterSpec = { kind: "integer", max: SINGLE_VALUE, min: SINGLE_VALUE };
const INTEGER_PAGE = 25;
const REAL_PAGE = 10;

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

describe("the numbers a parameter's slider counts in", () => {
  it("counts an integer parameter in its own whole numbers, so an arrow key steps it by 1 and Page Up by a tenth of its range", () => {
    expect(sliderAxis(INTEGER)).toEqual({ largeStep: INTEGER_PAGE, max: 256, min: 8, step: 1 });
    expect(sliderAxis(FEW)).toEqual({ largeStep: 1, max: 4, min: 1, step: 1 });
  });

  it("counts a real parameter in thousandths of its range, a Page key moving ten of them", () => {
    for (const spec of [LINEAR, LOGARITHMIC, WIDE]) {
      expect(sliderAxis(spec)).toEqual({
        largeStep: REAL_PAGE,
        max: SLIDER_STEPS,
        min: 0,
        step: 1,
      });
    }
  });

  it("counts a parameter with one value along the thousandths, which hold no range to step through", () => {
    expect(sliderAxis(SINGLE).max).toBe(SLIDER_STEPS);
    expect(valueOfSlider(SINGLE, SLIDER_STEPS * HALF)).toBe(SINGLE_VALUE);
  });

  it("gives every value of an integer parameter a number of its own, one apart, and reads each back", () => {
    for (const spec of [INTEGER, FEW]) {
      const axis = sliderAxis(spec);
      for (let value = axis.min; value <= axis.max; value += 1) {
        expect(sliderNumber(spec, value)).toBe(value);
        expect(valueOfSlider(spec, value)).toBe(value);
      }
    }
  });

  it("places a real value at the thousandth nearest it, and a number of the slider at its value", () => {
    expect(sliderNumber(LINEAR, QUARTER)).toBe(SLIDER_STEPS * QUARTER);
    expect(valueOfSlider(LINEAR, SLIDER_STEPS * QUARTER)).toBe(QUARTER);
    expect(sliderNumber(LOGARITHMIC, GEOMETRIC_MEAN)).toBe(SLIDER_STEPS * HALF);
  });

  it("refuses a number outside the slider", () => {
    expect(() => valueOfSlider(INTEGER, INTEGER_BOTTOM - 1)).toThrow(RangeError);
    expect(() => valueOfSlider(LINEAR, SLIDER_STEPS + 1)).toThrow(RangeError);
  });
});
