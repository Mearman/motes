import { describe, expect, it } from "vitest";
import { advanceRun, runWords } from "../src/run-said.ts";

const TARGET = 2_000_000_000;
const REACHED = 1234;

describe("what a run to a tick says of itself", () => {
  it("says it is under way, and once how it ended", () => {
    const running = advanceRun(undefined, { target: TARGET }, undefined);
    expect(runWords(running)).toBe("Running to tick 2,000,000,000.");
    expect(advanceRun(running, { target: TARGET }, undefined)).toBe(running);
    const stopped = advanceRun(running, undefined, REACHED);
    expect(runWords(stopped)).toBe("Stopped at tick 1,234.");
    expect(advanceRun(stopped, undefined, REACHED)).toBe(stopped);
    expect(runWords(advanceRun(running, undefined, TARGET))).toBe("Reached tick 2,000,000,000.");
  });

  it("says nothing before any run", () => {
    expect(runWords(advanceRun(undefined, undefined, REACHED))).toBe("");
  });

  it("stops saying it is under way when the run fails before any tick is drawn", () => {
    const running = advanceRun(undefined, { target: TARGET }, undefined);
    expect(runWords(advanceRun(running, undefined, undefined))).toBe(
      "The run stopped before any tick was drawn.",
    );
  });
});
