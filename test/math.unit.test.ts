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

/** How many units in the last place a result may differ from the engine's own function. */
const ULP_TOLERANCE = 8;
const SAMPLES = 4001;
const SIGN_BIT = 0x8000_0000_0000_0000n;

const view = new DataView(new ArrayBuffer(Float64Array.BYTES_PER_ELEMENT));

/** Maps a double to an integer that increases with the double, so the difference of two is their distance in ulp. */
function ordered(value: number): bigint {
  view.setFloat64(0, value);
  const bits = view.getBigUint64(0);

  return bits & SIGN_BIT ? SIGN_BIT - (bits & ~SIGN_BIT) : SIGN_BIT + bits;
}

function ulps(actual: number, expected: number): bigint {
  const difference = ordered(actual) - ordered(expected);

  return difference < 0n ? -difference : difference;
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
    expect(worst(grid(-700, 700), exp, Math.exp)).toBeLessThanOrEqual(BigInt(ULP_TOLERANCE));
    expect(worst(grid(-1, 1), exp, Math.exp)).toBeLessThanOrEqual(BigInt(ULP_TOLERANCE));
  });

  it("log", () => {
    expect(worst(grid(1e-300, 10), log, Math.log)).toBeLessThanOrEqual(BigInt(ULP_TOLERANCE));
    expect(worst(grid(0.5, 2), log, Math.log)).toBeLessThanOrEqual(BigInt(ULP_TOLERANCE));
    expect(worst([5e-324, 1e-310, 1e300, 1.7e308], log, Math.log)).toBeLessThanOrEqual(
      BigInt(ULP_TOLERANCE),
    );
  });

  it("sin and cos", () => {
    const inputs = [...grid(-50, 50), ...grid(-1e5, 1e5)];
    expect(worst(inputs, sin, Math.sin)).toBeLessThanOrEqual(BigInt(ULP_TOLERANCE));
    expect(worst(inputs, cos, Math.cos)).toBeLessThanOrEqual(BigInt(ULP_TOLERANCE));
  });

  it("tan, atan, asin and acos", () => {
    expect(worst(grid(-1.5, 1.5), tan, Math.tan)).toBeLessThanOrEqual(BigInt(ULP_TOLERANCE * 2));
    expect(worst(grid(-100, 100), atan, Math.atan)).toBeLessThanOrEqual(BigInt(ULP_TOLERANCE));
    expect(worst(grid(-1, 1), asin, Math.asin)).toBeLessThanOrEqual(BigInt(ULP_TOLERANCE * 2));
    expect(worst(grid(-1, 1), acos, Math.acos)).toBeLessThanOrEqual(BigInt(ULP_TOLERANCE * 2));
  });

  it("atan2, hypot and cbrt", () => {
    const angles = grid(0, 2 * Math.PI, 721);
    for (const radius of [1e-200, 1, 3, 1e200]) {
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
        grid(-100, 100),
        (x) => hypot(x, 3),
        (x) => Math.hypot(x, 3),
      ),
    ).toBeLessThanOrEqual(2n);
    expect(worst(grid(-1000, 1000), cbrt, Math.cbrt)).toBeLessThanOrEqual(BigInt(ULP_TOLERANCE));
  });

  it("pow", () => {
    expect(
      worst(
        grid(0.1, 50),
        (x) => pow(x, 2.5),
        (x) => Math.pow(x, 2.5),
      ),
    ).toBeLessThanOrEqual(BigInt(ULP_TOLERANCE * 4));
    expect(pow(2, 10)).toBe(1024);
    expect(pow(-2, 3)).toBe(-8);
    expect(pow(2, -2)).toBe(0.25);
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
    expect(pow(-8, 0.5)).toBeNaN();
    expect(asin(2)).toBeNaN();
    expect(acos(-2)).toBeNaN();
  });

  it("matches Math.atan2 on every signed-zero and infinity case", () => {
    const values = [-Infinity, -2, -0, 0, 2, Infinity];
    for (const y of values) {
      for (const x of values) {
        expect(
          Object.is(atan2(y, x), Math.atan2(y, x)) || ulps(atan2(y, x), Math.atan2(y, x)) <= 1n,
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
    for (let exponent = -1074; exponent <= 1023; exponent++) {
      expect(exactPowerOfTwo(exponent)).toBe(2 ** exponent);
    }
    expect(exactPowerOfTwo(1024)).toBe(Number.POSITIVE_INFINITY);
    expect(exactPowerOfTwo(-1075)).toBe(0);
    expect(powInt(3, 4)).toBe(81);
    expect(powInt(2, -3)).toBe(0.125);
  });
});
