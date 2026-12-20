import { describe, expect, it } from "vitest";
import {
  KEPT_EXPERIMENTS,
  keepExperiment,
  keptExperiment,
} from "../src/experiments/kept-experiments.ts";
import type { KeptExperiment } from "../src/experiments/kept-experiments.ts";

/**
 * Runs told so far, distinguishable by their count.
 * @param told - How many runs the search says it told.
 * @returns The runs.
 */
function runs(told: number): KeptExperiment {
  return {
    analysis: { status: "idle" },
    search: { error: `told ${String(told)}`, records: [], status: "cancelled" },
  };
}

describe("the runs kept for an experiment's address", () => {
  it("are found again under the address they were kept under, as last kept", () => {
    keepExperiment("found", runs(1), undefined);
    keepExperiment("found", runs(2), "found");
    expect(keptExperiment("found")).toEqual(runs(2));
    expect(keptExperiment("never-kept")).toBeUndefined();
  });

  it("move with the address when the page replaces it, leaving nothing under the old one", () => {
    keepExperiment("before-edit", runs(1), undefined);
    keepExperiment("after-edit", runs(1), "before-edit");
    expect(keptExperiment("before-edit")).toBeUndefined();
    expect(keptExperiment("after-edit")).toEqual(runs(1));
  });

  it(`are held for the ${String(KEPT_EXPERIMENTS)} experiments kept most recently`, () => {
    const addresses = Array.from(
      { length: KEPT_EXPERIMENTS + 1 },
      (_, index) => `recent-${String(index)}`,
    );
    for (const [index, address] of addresses.entries()) {
      keepExperiment(address, runs(index), undefined);
    }
    expect(keptExperiment("recent-0")).toBeUndefined();
    for (const [index, address] of addresses.slice(1).entries()) {
      expect(keptExperiment(address)).toEqual(runs(index + 1));
    }
  });
});
