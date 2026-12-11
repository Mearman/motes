import { describe, expect, it } from "vitest";
import { createRng, DEFAULT_QUANTUM, settleTransfers } from "../src/core/index.ts";
import type { Rng, Transfer } from "../src/core/index.ts";

const CELLS = 24;
const REQUESTS = 80;
const TRIALS = 200;
const MAX_UNITS = 5000;
const SEED = 20_261_211;
/** Requests may ask for more than a balance holds, so overdraft handling is exercised. */
const MAX_REQUEST_UNITS = 9000;

/** Hand-checked cases: a source holding HELD_BALANCE split between two equal requests leaves HALF_SHARE each. */
const HELD_BALANCE = 4;
const HALF_SHARE = 2;
const AMPLE_BALANCE = 10;
const SMALL_REQUEST = 3;
const COARSE_QUANTUM = 0.5;
const UNROUNDED_AMOUNT = 1.9;
const ROUNDED_AMOUNT = 1.5;
const STANDING_BALANCE = 5;
const OVERDRAWN_BALANCE = -2;

/** Balances and requests that are multiples of the quantum, drawn from a seeded generator. */
function scenario(rng: Readonly<Rng>): { balances: Float64Array; transfers: Transfer[] } {
  const balances = Float64Array.from(
    { length: CELLS },
    () => rng.nextInt(MAX_UNITS) * DEFAULT_QUANTUM,
  );
  const transfers = Array.from({ length: REQUESTS }, () => ({
    amount: rng.nextInt(MAX_REQUEST_UNITS) * DEFAULT_QUANTUM,
    from: rng.nextInt(CELLS),
    to: rng.nextInt(CELLS),
  }));

  return { balances, transfers };
}

function total(values: Readonly<Float64Array>): number {
  return values.reduce((sum, value) => sum + value, 0);
}

function applied(balances: Readonly<Float64Array>, change: Readonly<Float64Array>): Float64Array {
  return Float64Array.from(balances, (value, index) => value + (change[index] ?? 0));
}

describe("settleTransfers", () => {
  it("conserves the total exactly and never overdraws, for many random batches", () => {
    const rng = createRng(SEED);
    for (let trial = 0; trial < TRIALS; trial++) {
      const { balances, transfers } = scenario(rng);
      const change = settleTransfers(balances, transfers);
      const after = applied(balances, change);
      expect(total(change)).toBe(0);
      expect(total(after)).toBe(total(balances));
      expect(after.every((value) => value >= 0)).toBe(true);
    }
  });

  it("gives the same result whatever order the requests arrive in", () => {
    const rng = createRng(SEED);
    for (let trial = 0; trial < TRIALS; trial++) {
      const { balances, transfers } = scenario(rng);
      const shuffled = [...transfers];
      for (let index = shuffled.length - 1; index > 0; index--) {
        const other = rng.nextInt(index + 1);
        const held = shuffled[index];
        const swap = shuffled[other];
        if (held === undefined || swap === undefined) {
          throw new Error("shuffle index out of range");
        }
        shuffled[index] = swap;
        shuffled[other] = held;
      }
      expect(Array.from(settleTransfers(balances, shuffled))).toEqual(
        Array.from(settleTransfers(balances, transfers)),
      );
    }
  });

  it("scales competing requests from one source so it ends at zero", () => {
    const change = settleTransfers(Float64Array.from([HELD_BALANCE, 0, 0]), [
      { amount: HELD_BALANCE, from: 0, to: 1 },
      { amount: HELD_BALANCE, from: 0, to: 2 },
    ]);
    expect(Array.from(change)).toEqual([-HELD_BALANCE, HALF_SHARE, HALF_SHARE]);
  });

  it("serves requests in full when the source can afford them", () => {
    const change = settleTransfers(Float64Array.from([AMPLE_BALANCE, 0]), [
      { amount: SMALL_REQUEST, from: 0, to: 1 },
    ]);
    expect(Array.from(change)).toEqual([-SMALL_REQUEST, SMALL_REQUEST]);
  });

  it("rounds each amount down to a multiple of the quantum", () => {
    const change = settleTransfers(
      Float64Array.from([AMPLE_BALANCE, 0]),
      [{ amount: UNROUNDED_AMOUNT, from: 0, to: 1 }],
      COARSE_QUANTUM,
    );
    expect(Array.from(change)).toEqual([-ROUNDED_AMOUNT, ROUNDED_AMOUNT]);
  });

  it("ignores requests from a cell to itself and moves nothing from a negative balance", () => {
    const balances = Float64Array.from([STANDING_BALANCE, OVERDRAWN_BALANCE]);
    expect(
      Array.from(settleTransfers(balances, [{ amount: SMALL_REQUEST, from: 0, to: 0 }])),
    ).toEqual([0, 0]);
    expect(
      Array.from(settleTransfers(balances, [{ amount: SMALL_REQUEST, from: 1, to: 0 }])),
    ).toEqual([0, 0]);
  });

  it("does not modify the balances it is given", () => {
    const balances = Float64Array.from([HELD_BALANCE, 0]);
    settleTransfers(balances, [{ amount: HALF_SHARE, from: 0, to: 1 }]);
    expect(Array.from(balances)).toEqual([HELD_BALANCE, 0]);
  });

  it("rejects out-of-range indices and invalid amounts", () => {
    const balances = new Float64Array(HALF_SHARE);
    expect(() => settleTransfers(balances, [{ amount: 1, from: 0, to: HALF_SHARE }])).toThrow(
      RangeError,
    );
    expect(() => settleTransfers(balances, [{ amount: 1, from: -1, to: 0 }])).toThrow(RangeError);
    expect(() => settleTransfers(balances, [{ amount: 1, from: 0.5, to: 1 }])).toThrow(RangeError);
    expect(() => settleTransfers(balances, [{ amount: -1, from: 0, to: 1 }])).toThrow(RangeError);
    expect(() => settleTransfers(balances, [{ amount: Number.NaN, from: 0, to: 1 }])).toThrow(
      RangeError,
    );
  });
});
