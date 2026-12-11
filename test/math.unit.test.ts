import { describe, expect, it } from "vitest";
import {
  acos,
  asin,
  atan,
  atan2,
  cbrt,
  cos,
  exactPowerOfTwo,
  exp,
  hypot,
  log,
  MAX_TRIG_ARGUMENT,
  pow,
  powInt,
  sin,
  tan,
} from "../src/core/index.ts";
import {
  APPROXIMATED_MATH_MEMBERS,
  EXACT_MATH_MEMBERS,
  MATH_CONSTANTS,
} from "../determinism.config.ts";
import cases from "./fixtures/math-cases.json" with { type: "json" };

/** How many units in the last place a result may differ from the engine's own function. */
const ULP_TOLERANCE = 8;
const SAMPLES = 4001;
const SIGN_BIT = 0x8000_0000_0000_0000n;
const NO_DISTANCE = BigInt(0);
/** The ulp tolerances of the functions whose error bound differs from the common one. */
const ATAN2_ULP_TOLERANCE = BigInt(1);
const HYPOT_ULP_TOLERANCE = BigInt(2);
const POW_ULP_FACTOR = 4;
const POW_ULP_TOLERANCE = BigInt(ULP_TOLERANCE * POW_ULP_FACTOR);
/** The number of angles sampled around the circle for the `atan2` accuracy check. */
const ANGLE_SAMPLES = 721;
/** A finite magnitude used for the signed cases of `atan2`, and a magnitude beyond the domain of `asin` and `acos`. */
const FINITE_SAMPLE = 2;
const OUT_OF_DOMAIN = 2;
/** The range of binary exponents of a double, from the smallest subnormal to the largest finite power of two. */
const MIN_EXPONENT = -1074;
const MAX_EXPONENT = 1023;
interface Range {
  readonly from: number;
  readonly to: number;
}

function gridOf(range: Range): number[] {
  return grid(range.from, range.to);
}

const view = new DataView(new ArrayBuffer(Float64Array.BYTES_PER_ELEMENT));

/** Maps a double to an integer that increases with the double, so the difference of two is their distance in ulp. */
function ordered(value: number): bigint {
  view.setFloat64(0, value);
  const bits = view.getBigUint64(0);

  return bits & SIGN_BIT ? SIGN_BIT - (bits & ~SIGN_BIT) : SIGN_BIT + bits;
}

function ulps(actual: number, expected: number): bigint {
  const difference = ordered(actual) - ordered(expected);

  return difference < NO_DISTANCE ? -difference : difference;
}

function grid(from: number, to: number, count = SAMPLES): number[] {
  return Array.from({ length: count }, (_, index) => from + ((to - from) * index) / (count - 1));
}

function worst(
  inputs: readonly number[],
  ours: (x: number) => number,
  reference: (x: number) => number,
): bigint {
  let largest = 0n;
  for (const input of inputs) {
    const distance = ulps(ours(input), reference(input));
    if (distance > largest) {
      largest = distance;
    }
  }

  return largest;
}

describe("Math classification", () => {
  it("classifies every member of the running engine's Math as exact, constant or approximated", () => {
    const classified = [...EXACT_MATH_MEMBERS, ...MATH_CONSTANTS, ...APPROXIMATED_MATH_MEMBERS];
    for (const name of Object.getOwnPropertyNames(Math)) {
      expect(classified).toContain(name);
    }
    expect(new Set(classified).size).toBe(classified.length);
  });

  it("bans the functions the core replaces", () => {
    for (const name of [
      "sin",
      "cos",
      "tan",
      "atan",
      "atan2",
      "exp",
      "log",
      "pow",
      "cbrt",
      "hypot",
      "random",
    ]) {
      expect(APPROXIMATED_MATH_MEMBERS).toContain(name);
    }
    expect(APPROXIMATED_MATH_MEMBERS).not.toContain("sqrt");
    expect(APPROXIMATED_MATH_MEMBERS).not.toContain("floor");
  });
});

describe("accuracy against the engine", () => {
  it("exp", () => {
    for (const range of cases.expRanges) {
      expect(worst(gridOf(range), exp, Math.exp)).toBeLessThanOrEqual(BigInt(ULP_TOLERANCE));
    }
  });

  it("log", () => {
    for (const range of cases.logRanges) {
      expect(worst(gridOf(range), log, Math.log)).toBeLessThanOrEqual(BigInt(ULP_TOLERANCE));
    }
    expect(worst(cases.logExtremes, log, Math.log)).toBeLessThanOrEqual(BigInt(ULP_TOLERANCE));
  });

  it("sin and cos", () => {
    const inputs = cases.sinCosRanges.flatMap(gridOf);
    expect(worst(inputs, sin, Math.sin)).toBeLessThanOrEqual(BigInt(ULP_TOLERANCE));
    expect(worst(inputs, cos, Math.cos)).toBeLessThanOrEqual(BigInt(ULP_TOLERANCE));
  });

  it("tan, atan, asin and acos", () => {
    expect(worst(gridOf(cases.tanRange), tan, Math.tan)).toBeLessThanOrEqual(
      BigInt(ULP_TOLERANCE * 2),
    );
    expect(worst(gridOf(cases.atanRange), atan, Math.atan)).toBeLessThanOrEqual(
      BigInt(ULP_TOLERANCE),
    );
    expect(worst(grid(-1, 1), asin, Math.asin)).toBeLessThanOrEqual(BigInt(ULP_TOLERANCE * 2));
    expect(worst(grid(-1, 1), acos, Math.acos)).toBeLessThanOrEqual(BigInt(ULP_TOLERANCE * 2));
  });

  it("atan2, hypot and cbrt", () => {
    const angles = grid(0, 2 * Math.PI, ANGLE_SAMPLES);
    for (const radius of cases.atan2Radii) {
      expect(
        worst(
          angles,
          (angle) => atan2(radius * Math.sin(angle), radius * Math.cos(angle)),
          (angle) => Math.atan2(radius * Math.sin(angle), radius * Math.cos(angle)),
        ),
      ).toBeLessThanOrEqual(BigInt(ULP_TOLERANCE));
    }
    expect(
      worst(
        gridOf(cases.hypotRange),
        (x) => hypot(x, cases.hypotSecond),
        (x) => Math.hypot(x, cases.hypotSecond),
      ),
    ).toBeLessThanOrEqual(HYPOT_ULP_TOLERANCE);
    expect(worst(gridOf(cases.cbrtRange), cbrt, Math.cbrt)).toBeLessThanOrEqual(
      BigInt(ULP_TOLERANCE),
    );
  });

  it("pow", () => {
    expect(
      worst(
        gridOf(cases.powRange),
        (x) => pow(x, cases.powExponent),
        (x) => Math.pow(x, cases.powExponent),
      ),
    ).toBeLessThanOrEqual(POW_ULP_TOLERANCE);
    for (const { base, exponent, expected } of cases.powCases) {
      expect(pow(base, exponent)).toBe(expected);
    }
  });
});

describe("special values", () => {
  it("handles zeros, infinities and NaN like Math", () => {
    expect(exp(Number.NaN)).toBeNaN();
    expect(exp(Number.NEGATIVE_INFINITY)).toBe(0);
    expect(exp(Number.POSITIVE_INFINITY)).toBe(Number.POSITIVE_INFINITY);
    expect(exp(0)).toBe(1);
    expect(log(0)).toBe(Number.NEGATIVE_INFINITY);
    expect(log(-1)).toBeNaN();
    expect(log(1)).toBe(0);
    expect(log(Number.POSITIVE_INFINITY)).toBe(Number.POSITIVE_INFINITY);
    expect(sin(0)).toBe(0);
    expect(cos(0)).toBe(1);
    expect(pow(0, 0)).toBe(1);
    expect(pow(0, -1)).toBe(Number.POSITIVE_INFINITY);
    expect(pow(cases.rootOfNegative.base, cases.rootOfNegative.exponent)).toBeNaN();
    expect(asin(OUT_OF_DOMAIN)).toBeNaN();
    expect(acos(-OUT_OF_DOMAIN)).toBeNaN();
  });

  it("matches Math.atan2 on every signed-zero and infinity case", () => {
    const values = [-Infinity, -FINITE_SAMPLE, -0, 0, FINITE_SAMPLE, Infinity];
    for (const y of values) {
      for (const x of values) {
        expect(
          Object.is(atan2(y, x), Math.atan2(y, x)) ||
            ulps(atan2(y, x), Math.atan2(y, x)) <= ATAN2_ULP_TOLERANCE,
        ).toBe(true);
      }
    }
    expect(atan2(Number.NaN, 1)).toBeNaN();
    expect(atan2(1, Number.NaN)).toBeNaN();
  });

  it("rejects trigonometric arguments it cannot reduce exactly", () => {
    expect(() => sin(MAX_TRIG_ARGUMENT + 1)).toThrow(RangeError);
    expect(() => cos(Number.POSITIVE_INFINITY)).toThrow(RangeError);
    expect(() => sin(Number.NaN)).toThrow(RangeError);
  });

  it("builds exact powers of two across the whole double range", () => {
    for (let exponent = MIN_EXPONENT; exponent <= MAX_EXPONENT; exponent++) {
      expect(exactPowerOfTwo(exponent)).toBe(2 ** exponent);
    }
    expect(exactPowerOfTwo(MAX_EXPONENT + 1)).toBe(Number.POSITIVE_INFINITY);
    expect(exactPowerOfTwo(MIN_EXPONENT - 1)).toBe(0);
    for (const { base, exponent, expected } of cases.powInt) {
      expect(powInt(base, exponent)).toBe(expected);
    }
  });
});
