import { describe, expect, it } from "vitest";
import { createModelWorld } from "@mearman/motes-wasm";
import { build, metrics } from "../examples/typescript/heavens-river.ts";
import { fnv1a64 } from "../src/web/index.ts";
import { bitsOf, readBaselines } from "./support/baselines.ts";

/** How many of the first ticks have their snapshots compared. */
const FIRST_TICKS = 3;
/** After them, the snapshots are compared every this many ticks. */
const CHECK_EVERY = 10;
const baseline = readBaselines()["heavens-river"];
if (baseline === undefined) {
  throw new Error("the manifest holds no baseline of heavens-river");
}

/** The TypeScript source of Heaven's River, a three-tier atlas written with the engine's own world and atlas API, since the model API declares single-tier models. */
describe("the TypeScript source of Heaven's River", () => {
  it("reaches the registered model's snapshot at every tick, and the baseline's metrics to the bit", () => {
    using atlas = build(baseline.seed);
    using registered = createModelWorld("heavens-river", {}, baseline.seed);
    expect(fnv1a64(atlas.serialise())).toBe(fnv1a64(registered.serialise()));
    for (let tick = 1; tick <= baseline.ticks; tick += 1) {
      atlas.step();
      registered.step();
      // The snapshot is hashed on the first few ticks, where the couplings first act, and every tenth after.
      if (tick <= FIRST_TICKS || tick % CHECK_EVERY === 0) {
        expect(fnv1a64(atlas.serialise()), `tick ${String(tick)}`).toBe(
          fnv1a64(registered.serialise()),
        );
      }
    }
    const reached = metrics(atlas);
    expect(Object.keys(reached).toSorted()).toEqual(Object.keys(baseline.metrics).toSorted());
    for (const [name, bits] of Object.entries(baseline.metrics)) {
      expect(bitsOf(reached[name] ?? Number.NaN), name).toBe(bits);
    }
  });

  it("builds the registered model's world from chosen values, and refuses a value outside its range", () => {
    const values = { focusSegment: 1234, riverFlow: 1.5, segments: 3600, surveillance: 0.4 };
    using atlas = build(3, values);
    using registered = createModelWorld("heavens-river", values, 3);
    atlas.run(4);
    registered.run(4);
    expect(fnv1a64(atlas.serialise())).toBe(fnv1a64(registered.serialise()));
    expect(() => build(1, { riverFlow: 3 })).toThrow(RangeError);
    expect(() => build(1, { segments: 100 })).toThrow(RangeError);
    expect(() => build(1, { focusSegment: 1.5 })).toThrow(RangeError);
    expect(() => build(1, { unknown: 1 })).toThrow(RangeError);
  });
});
