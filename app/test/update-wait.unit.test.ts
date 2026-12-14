import { describe, expect, it } from "vitest";
import { activationWaitMs } from "../src/components/update-wait.ts";

/** One megabit a second, the connection the wait assumes, in bytes a second. */
const BYTES_PER_SECOND = 125_000;
const MILLISECONDS_PER_SECOND = 1000;
const SECONDS = 10;
const LARGEST_FILE = BYTES_PER_SECOND * SECONDS;

describe("activationWaitMs", () => {
  it("is the time the largest file takes at one megabit", () => {
    expect(activationWaitMs(LARGEST_FILE)).toBe(SECONDS * MILLISECONDS_PER_SECOND);
  });

  it("rounds a part of a second up to the whole second", () => {
    expect(activationWaitMs(BYTES_PER_SECOND + 1)).toBe(2 * MILLISECONDS_PER_SECOND);
  });

  it("grows with the file", () => {
    expect(activationWaitMs(2 * LARGEST_FILE)).toBeGreaterThan(activationWaitMs(LARGEST_FILE));
  });
});
