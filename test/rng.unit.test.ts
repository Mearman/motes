import { describe, expect, it } from "vitest";
import { createRng, createRngFromState, seedState } from "../src/core/index.ts";
import reference from "./fixtures/rng-reference.json" with { type: "json" };

/** The reference seed, state and stream in the fixture come from an independent implementation of splitmix32 seeding and xoshiro128** (Python, exact integer masks), not from this code. */
const RESUME_SEED = 7;
const RESUME_SKIP = 100;
const RESUME_CHECK = 4;
const RANGE_SEED = 99;
const RANGE_DRAWS = 10_000;
const RANGE_BOUND = 7;
const BIAS_SEED = 2024;
const BIAS_DRAWS = 30_000;
const BIAS_BUCKETS = 3;
const BIAS_SIGMAS = 5;
const NON_INTEGER_BOUND = 1.5;

function draw(rng: Readonly<{ nextU32: () => number }>, count: number): number[] {
  return Array.from({ length: count }, () => rng.nextU32());
}

describe("seedState", () => {
  it("expands a seed with splitmix32", () => {
    expect(seedState(reference.seed)).toEqual(reference.state);
  });
});

describe("createRng", () => {
  it("reproduces the reference stream", () => {
    expect(draw(createRng(reference.seed), reference.stream.length)).toEqual(reference.stream);
  });

  it("resumes exactly from a saved state", () => {
    const rng = createRng(RESUME_SEED);
    draw(rng, RESUME_SKIP);
    const resumed = createRngFromState(rng.state());
    expect(draw(resumed, RESUME_CHECK)).toEqual(draw(rng, RESUME_CHECK));
  });

  it("keeps floats in [0, 1) and ints in range", () => {
    const rng = createRng(RANGE_SEED);
    // Collected rather than asserted per draw, so thousands of draws stay cheap.
    let outOfRange = 0;
    for (let i = 0; i < RANGE_DRAWS; i++) {
      const float = rng.nextFloat();
      const integer = rng.nextInt(RANGE_BOUND);
      if (float < 0 || float >= 1 || integer < 0 || integer >= RANGE_BOUND) {
        outOfRange++;
      }
    }
    expect(outOfRange).toBe(0);
  });

  it("is unbiased across a small bound", () => {
    const rng = createRng(BIAS_SEED);
    const counts = Array.from({ length: BIAS_BUCKETS }, () => 0);
    for (let i = 0; i < BIAS_DRAWS; i++) {
      const bucket = rng.nextInt(BIAS_BUCKETS);
      counts[bucket] = (counts[bucket] ?? 0) + 1;
    }
    // Five standard deviations of a fair split into equal buckets.
    const probability = 1 / BIAS_BUCKETS;
    const expected = BIAS_DRAWS * probability;
    const sigma = Math.sqrt(BIAS_DRAWS * probability * (1 - probability));
    for (const count of counts) {
      expect(Math.abs(count - expected)).toBeLessThan(BIAS_SIGMAS * sigma);
    }
  });

  it("rejects invalid bounds and the all-zero state", () => {
    const rng = createRng(1);
    expect(() => rng.nextInt(0)).toThrow(RangeError);
    expect(() => rng.nextInt(NON_INTEGER_BOUND)).toThrow(RangeError);
    expect(() => createRngFromState([0, 0, 0, 0])).toThrow(Error);
  });
});
