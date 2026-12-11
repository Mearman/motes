import { describe, expect, it } from "vitest";
import { decodeUnit, encodeUnit, parameterNames, validateSpace } from "../src/search/parameter.ts";
import type { ParameterSpace } from "../src/search/parameter.ts";

const space: ParameterSpace = {
  rate: { kind: "real", min: 2, max: 6 },
  scale: { kind: "real", min: 1, max: 100, scale: "log" },
  count: { kind: "integer", min: 3, max: 7 },
  mode: { kind: "choice", choices: ["a", "b", 3, "d"] },
};

describe("decodeUnit", () => {
  it("maps the corners and the middle of the cube", () => {
    expect(decodeUnit(space, [0, 0, 0, 0])).toEqual({ rate: 2, scale: 1, count: 3, mode: "a" });
    expect(decodeUnit(space, [1, 1, 1, 1])).toEqual({ rate: 6, scale: 100, count: 7, mode: "d" });
    const middle = decodeUnit(space, [0.5, 0.5, 0.5, 0.5]);
    expect(middle.rate).toBe(4);
    expect(middle.count).toBe(5);
    expect(middle.mode).toBe(3);
    expect(middle.scale).toBeCloseTo(10, 12);
  });

  it("gives each choice an equal slice of [0, 1)", () => {
    const picks = [0, 0.2499, 0.25, 0.4999, 0.5, 0.7499, 0.75, 0.9999].map(
      (u) => decodeUnit(space, [0, 0, 0, u]).mode,
    );
    expect(picks).toEqual(["a", "a", "b", "b", 3, 3, "d", "d"]);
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
    expect(() => decodeUnit(space, [0, 0, 0, 1.0001])).toThrow(RangeError);
    expect(() => decodeUnit(space, [-0.1, 0, 0, 0])).toThrow(RangeError);
    expect(() => decodeUnit(space, [Number.NaN, 0, 0, 0])).toThrow(RangeError);
  });
});

describe("encodeUnit", () => {
  it("inverts decodeUnit on every parameter kind", () => {
    const values = { rate: 3.5, scale: 31.6, count: 6, mode: "b" };
    const back = decodeUnit(space, encodeUnit(space, values));
    expect(back.rate).toBeCloseTo(3.5, 12);
    expect(back.scale).toBeCloseTo(31.6, 10);
    expect(back.count).toBe(6);
    expect(back.mode).toBe("b");
  });

  it("round-trips every integer and choice exactly", () => {
    const failures: string[] = [];
    for (let count = 3; count <= 7; count++) {
      const decoded = decodeUnit(space, encodeUnit(space, { rate: 2, scale: 1, count, mode: "a" }));
      if (decoded.count !== count) {
        failures.push(`count ${String(count)}`);
      }
    }
    for (const mode of ["a", "b", 3, "d"]) {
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
