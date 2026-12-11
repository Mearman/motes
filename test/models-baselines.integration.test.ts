import { describe, expect, it } from "vitest";
import baselines from "./baselines/models.json" with { type: "json" };
import { baselineFor } from "./support/baselines.ts";
import { models } from "../src/models/index.ts";

describe("model registry", () => {
  it("has unique identifiers made of lower-case words and hyphens", () => {
    const ids = models.map((model) => model.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.filter((id) => !/^[a-z]+(?:-[a-z]+)*$/.test(id))).toEqual([]);
  });

  it("stores a baseline for exactly the models there are", () => {
    expect(Object.keys(baselines).toSorted()).toEqual(models.map((model) => model.id).toSorted());
  });
});

for (const model of models) {
  describe(`model ${model.id}`, () => {
    it("reproduces its stored baseline exactly (refresh with `pnpm baselines` after a deliberate change)", () => {
      const stored: unknown = (baselines as Record<string, unknown>)[model.id];
      expect(baselineFor(model)).toEqual(stored);
    });

    it("draws only fields that exist and reports finite metrics", () => {
      const baseline = baselineFor(model);
      expect(Object.values(baseline.metrics).filter((value) => !Number.isFinite(value))).toEqual(
        [],
      );
    });
  });
}
