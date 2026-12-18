import { describe, expect, it } from "vitest";
import { readEntry } from "../src/number-entry.ts";

const SEED = { max: 4_294_967_295, min: 0, whole: true } as const;
const SIZE = { max: 128, min: 4, whole: true } as const;
const RATE = { max: 1, min: 0, whole: false } as const;
const OPEN_ENDED = { max: Number.POSITIVE_INFINITY, min: 0, whole: true } as const;

describe("reading what was typed into a number field", () => {
  it("takes a number within the limits, whatever the spaces around it", () => {
    expect(readEntry("42", SEED, "The seed")).toEqual({ kind: "value", value: 42 });
    expect(readEntry("  7 ", SEED, "The seed")).toEqual({ kind: "value", value: 7 });
    expect(readEntry("0.25", RATE, "The rate")).toEqual({ kind: "value", value: 0.25 });
    expect(readEntry("4294967295", SEED, "The seed")).toEqual({
      kind: "value",
      value: 4_294_967_295,
    });
    expect(readEntry("004", SIZE, "The size")).toEqual({ kind: "value", value: 4 });
  });

  it("refuses text that is not a number and says what the field takes", () => {
    for (const text of ["", "abc", "1e3", "1,000", "0x10", "--5", "5 5", "NaN", "Infinity"]) {
      expect(readEntry(text, SEED, "The seed")).toEqual({
        kind: "refused",
        message: "The seed must be a whole number from 0 to 4294967295.",
      });
    }
  });

  it("refuses a negative number, a fraction in a whole-number field and a number out of range", () => {
    for (const text of ["-5", "2.5", "4294967296", "123456789012345678901"]) {
      expect(readEntry(text, SEED, "The seed").kind).toBe("refused");
    }
    expect(readEntry("0", SIZE, "The size")).toEqual({
      kind: "refused",
      message: "The size must be a whole number from 4 to 128.",
    });
    expect(readEntry("5000", SIZE, "The size").kind).toBe("refused");
    expect(readEntry("1.5", RATE, "The rate")).toEqual({
      kind: "refused",
      message: "The rate must be a number from 0 to 1.",
    });
  });

  it("describes a field with no upper limit by its least value", () => {
    expect(readEntry("-1", OPEN_ENDED, "The tick count")).toEqual({
      kind: "refused",
      message: "The tick count must be a whole number of at least 0.",
    });
    expect(readEntry("100000", OPEN_ENDED, "The tick count").kind).toBe("value");
  });
});
