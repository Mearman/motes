import { describe, expect, it } from "vitest";
import { decodeUnit, encodeUnit, parameterNames, validateSpace } from "../src/search/parameter.ts";
import choiceSlices from "./fixtures/search-choice-slices.json" with { type: "json" };
import type { ParameterSpace } from "../src/search/parameter.ts";

/** The numeric member of the choice parameter, beside three strings. */
const NUMERIC_CHOICE = 3;
/** Midpoint of the unit interval. */
const MIDDLE = 0.5;
/** The middle of `rate`, which spans 2 to 6. */
const RATE_MIDDLE = 4;
/** The middle of `count`, which spans 3 to 7. */
const COUNT_MIDDLE = 5;
/** The geometric middle of `scale`, which spans 1 to 100 on a log scale. */
const SCALE_MIDDLE = 10;
/** Decimal places of agreement for a value computed through one logarithm. */
const LOG_PRECISION = 12;
/** Decimal places of agreement for a value that round-trips through the logarithm and exponential. */
const ROUND_TRIP_PRECISION = 10;
/** Just above the top of the unit interval. */
const ABOVE_UNIT = 1.0001;
/** Just below the bottom of the unit interval. */
const BELOW_UNIT = -0.1;
/** A rate inside `rate`'s bounds that survives a round trip. */
const ROUND_TRIP_RATE = 3.5;
/** A scale inside `scale`'s bounds that survives a round trip. */
const ROUND_TRIP_SCALE = 31.6;
/** A count inside `count`'s bounds. */
const ROUND_TRIP_COUNT = 6;
/** Lowest and highest values of the `count` integer parameter. */
const COUNT_MIN = 3;
const COUNT_MAX = 7;

const space: ParameterSpace = {
  rate: { kind: "real", min: 2, max: 6 },
  scale: { kind: "real", min: 1, max: 100, scale: "log" },
  count: { kind: "integer", min: 3, max: 7 },
  mode: { kind: "choice", choices: ["a", "b", NUMERIC_CHOICE, "d"] },
};

describe("decodeUnit", () => {
  it("maps the corners and the middle of the cube", () => {
    expect(decodeUnit(space, [0, 0, 0, 0])).toEqual({ rate: 2, scale: 1, count: 3, mode: "a" });
    expect(decodeUnit(space, [1, 1, 1, 1])).toEqual({ rate: 6, scale: 100, count: 7, mode: "d" });
    const middle = decodeUnit(space, [MIDDLE, MIDDLE, MIDDLE, MIDDLE]);
    expect(middle.rate).toBe(RATE_MIDDLE);
    expect(middle.count).toBe(COUNT_MIDDLE);
    expect(middle.mode).toBe(NUMERIC_CHOICE);
    expect(middle.scale).toBeCloseTo(SCALE_MIDDLE, LOG_PRECISION);
  });

  it("gives each choice an equal slice of [0, 1)", () => {
    const picks = choiceSlices.probes.map((u) => decodeUnit(space, [0, 0, 0, u]).mode);
    expect(picks).toEqual(choiceSlices.picks);
  });

  it("keeps the declaration order of the names", () => {
    expect(parameterNames(space)).toEqual(["rate", "scale", "count", "mode"]);
    expect(Object.keys(decodeUnit(space, [0, 0, 0, 0]))).toEqual([
      "rate",
      "scale",
      "count",
      "mode",
    ]);
  });

  it("rejects a point of the wrong length or outside the cube", () => {
    expect(() => decodeUnit(space, [0, 0, 0])).toThrow(RangeError);
    expect(() => decodeUnit(space, [0, 0, 0, ABOVE_UNIT])).toThrow(RangeError);
    expect(() => decodeUnit(space, [BELOW_UNIT, 0, 0, 0])).toThrow(RangeError);
    expect(() => decodeUnit(space, [Number.NaN, 0, 0, 0])).toThrow(RangeError);
  });
});

describe("encodeUnit", () => {
  it("inverts decodeUnit on every parameter kind", () => {
    const values = {
      rate: ROUND_TRIP_RATE,
      scale: ROUND_TRIP_SCALE,
      count: ROUND_TRIP_COUNT,
      mode: "b",
    };
    const back = decodeUnit(space, encodeUnit(space, values));
    expect(back.rate).toBeCloseTo(ROUND_TRIP_RATE, LOG_PRECISION);
    expect(back.scale).toBeCloseTo(ROUND_TRIP_SCALE, ROUND_TRIP_PRECISION);
    expect(back.count).toBe(ROUND_TRIP_COUNT);
    expect(back.mode).toBe("b");
  });

  it("round-trips every integer and choice exactly", () => {
    const failures: string[] = [];
    for (let count = COUNT_MIN; count <= COUNT_MAX; count++) {
      const decoded = decodeUnit(space, encodeUnit(space, { rate: 2, scale: 1, count, mode: "a" }));
      if (decoded.count !== count) {
        failures.push(`count ${String(count)}`);
      }
    }
    for (const mode of ["a", "b", NUMERIC_CHOICE, "d"]) {
      const decoded = decodeUnit(space, encodeUnit(space, { rate: 2, scale: 1, count: 3, mode }));
      if (decoded.mode !== mode) {
        failures.push(`mode ${String(mode)}`);
      }
    }
    expect(failures).toEqual([]);
  });

  it("rejects missing, out-of-range, fractional and unknown values", () => {
    const ok = { rate: 3, scale: 2, count: 4, mode: "a" };
    expect(() => encodeUnit(space, { rate: 3, scale: 2, count: 4 })).toThrow(RangeError);
    expect(() => encodeUnit(space, { ...ok, rate: 7 })).toThrow(RangeError);
    expect(() => encodeUnit(space, { ...ok, count: 4.5 })).toThrow(RangeError);
    expect(() => encodeUnit(space, { ...ok, mode: "z" })).toThrow(RangeError);
  });
});

describe("validateSpace", () => {
  it("accepts a well-formed space", () => {
    expect(() => {
      validateSpace(space);
    }).not.toThrow();
  });

  it.each([
    ["an empty space", {}],
    ["inverted bounds", { x: { kind: "real", min: 2, max: 1 } }],
    ["a log scale reaching zero", { x: { kind: "real", min: 0, max: 1, scale: "log" } }],
    ["a fractional integer bound", { x: { kind: "integer", min: 0.5, max: 3 } }],
    ["no choices", { x: { kind: "choice", choices: [] } }],
    ["repeated choices", { x: { kind: "choice", choices: ["a", "a"] } }],
    ["a name that looks like an array index", { "12": { kind: "real", min: 0, max: 1 } }],
    ["a non-finite bound", { x: { kind: "real", min: 0, max: Number.POSITIVE_INFINITY } }],
  ] satisfies [string, ParameterSpace][])("rejects %s", (_name, bad) => {
    expect(() => {
      validateSpace(bad);
    }).toThrow(RangeError);
  });
});
