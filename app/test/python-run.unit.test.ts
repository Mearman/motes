import { describe, expect, it } from "vitest";
import { outcomeFor, standingAttempt } from "../src/hooks/use-python-run.ts";
import type { PythonAttempt } from "../src/hooks/use-python-run.ts";
import { pythonStartFailure } from "../src/runtime/python-start.ts";
import { didNotStart, isStuck } from "../src/workbench/status-store.ts";

const SOURCE = "code";
const NOW = { build: 2, seed: 1, ticks: 50 };
const CHECKED: PythonAttempt = {
  build: NOW.build,
  kind: "check",
  outcome: { digest: "0", tick: 3, type: "identical" },
  source: SOURCE,
};
const RAN: PythonAttempt = {
  kind: "run",
  outcome: { message: "ValueError: no", line: undefined, type: "failed" },
  seed: NOW.seed,
  source: SOURCE,
  ticks: NOW.ticks,
};

describe("what running Python found", () => {
  it("stands for a check until the stage builds another world, whatever the form's fields say", () => {
    const ticks = 9;
    expect(standingAttempt(CHECKED, { ...NOW, seed: 9, ticks })).toBe(CHECKED);
    expect(standingAttempt(CHECKED, { ...NOW, build: NOW.build + 1 })).toBeUndefined();
  });

  it("stands for a run until its seed or its ticks are others, whatever the stage builds", () => {
    const ticks = 9;
    expect(standingAttempt(RAN, { ...NOW, build: NOW.build + 1 })).toBe(RAN);
    expect(standingAttempt(RAN, { ...NOW, seed: 9 })).toBeUndefined();
    expect(standingAttempt(RAN, { ...NOW, ticks })).toBeUndefined();
  });

  it("goes once the code is another, unless it is still under way", () => {
    const running: PythonAttempt = { ...RAN, outcome: { type: "running" } };
    expect(outcomeFor(CHECKED, SOURCE)).toBe(CHECKED.outcome);
    expect(outcomeFor(CHECKED, "other")).toEqual({ type: "idle" });
    expect(outcomeFor(RAN, "other")).toEqual({ type: "idle" });
    expect(outcomeFor(running, "other")).toBe(running.outcome);
    expect(standingAttempt(running, { ...NOW, seed: 9 })).toBe(running);
    expect(outcomeFor(undefined, SOURCE)).toEqual({ type: "idle" });
  });
});

describe("Python that did not start", () => {
  it.each([
    "Failed to fetch",
    "NetworkError when attempting to fetch resource.",
    "Load failed",
    "Failed to fetch dynamically imported module: https://example.com/pyodide.mjs",
    "error loading dynamically imported module: https://example.com/pyodide.mjs",
    "Importing a module script failed.",
  ])("says it could not be downloaded, for the engine that words it as %s", (message) => {
    expect(pythonStartFailure(new TypeError(message))).toBe(
      "Python could not be downloaded. Check the connection and run again.",
    );
  });

  it("gives any other error as it is", () => {
    expect(pythonStartFailure(new Error("no wheel"))).toBe("Python did not start: no wheel");
  });
});

describe("a run stopped by an error", () => {
  const failure = { message: "no", source: undefined, tick: 4 };

  it("goes no further than the tick it stopped at, and goes on from an earlier one", () => {
    expect(isStuck({ error: undefined, failure: undefined, tick: 4 })).toBe(false);
    expect(isStuck({ error: "no", failure, tick: 4 })).toBe(true);
    expect(isStuck({ error: "no", failure, tick: 3 })).toBe(false);
  });

  it("goes nowhere when it was never built", () => {
    expect(isStuck({ error: "no", failure: undefined, tick: undefined })).toBe(true);
    expect(isStuck({ error: "no", failure: { ...failure, tick: undefined }, tick: 4 })).toBe(true);
  });

  it("is told from one that did not start, whatever an earlier version left drawn", () => {
    const unbuilt = { ...failure, tick: undefined };
    expect(didNotStart({ error: undefined, failure: undefined, tick: 4 })).toBe(false);
    expect(didNotStart({ error: "no", failure, tick: 4 })).toBe(false);
    // A worker ended for a tick that never came back stopped a run that had started.
    expect(didNotStart({ error: "no", failure: undefined, tick: 4 })).toBe(false);
    expect(didNotStart({ error: "no", failure: undefined, tick: undefined })).toBe(true);
    expect(didNotStart({ error: "no", failure: unbuilt, tick: 4 })).toBe(true);
  });
});
