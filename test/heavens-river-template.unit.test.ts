import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createModelWorld } from "@mearman/motes-wasm";
import type { ModelWorld } from "@mearman/motes-wasm";
import { fnv1a64 } from "../src/web/index.ts";
import { bitsOf, readBaselines } from "./support/baselines.ts";
import { corpusCases, isModelWorld, loadTypeScript } from "./support/printed-corpus.ts";

/** How many of the first ticks have their snapshots compared. */
const FIRST_TICKS = 3;
/** After them, the snapshots are compared every this many ticks. */
const CHECK_EVERY = 10;
/** The seed and the ticks of the run with chosen values. */
const CHOSEN = { seed: 3, ticks: 4 };

const directory = mkdtempSync(join(tmpdir(), "motes-heavens-river-"));
afterAll(() => {
  rmSync(directory, { force: true, recursive: true });
});

const entry = corpusCases().find((found) => found.id === "heavens-river");
if (entry === undefined) {
  throw new Error("the corpus has no case of heavens-river");
}
const program = await loadTypeScript(entry, directory);
const baseline = readBaselines()["heavens-river"];
if (baseline === undefined) {
  throw new Error("the manifest holds no baseline of heavens-river");
}

/** The cost of one baseline tick of this comparison on an idle host, in milliseconds: stepping both worlds plus the snapshot hashes amortised over the ticks, taken as the slowest of repeated runs on an idle fleet host (Apple silicon, release wasm build). Stepping is about four fifths of it, so hashing fewer ticks would not change the budget's shape. */
const MS_PER_TICK = 1_300;
/** How many times the idle cost the test may take, to cover a host shared with other test runs. */
const LOAD_MARGIN = 4;
/** The time the comparison of every baseline tick may take, derived from its work count rather than a bare figure. */
const COMPARISON_BUDGET_MS = baseline.ticks * MS_PER_TICK * LOAD_MARGIN;

/**
 * Builds the printed template's world.
 * @param seed - The seed.
 * @param values - Values over the defaults.
 * @returns The world.
 * @throws TypeError when the program builds no world.
 */
function built(seed: number, values?: Readonly<Record<string, number>>): ModelWorld {
  const world = program.build(seed, values);
  if (!isModelWorld(world)) {
    throw new TypeError("the printed template built no world");
  }

  return world;
}

/** The template document of Heaven's River, printed as TypeScript and run on the model API: its three tiers step with the registered model's atlas tick by tick. */
describe("the template of Heaven's River printed as TypeScript", () => {
  it(
    "reaches the registered model's snapshot at every compared tick, and the baseline's metrics to the bit",
    () => {
      using world = built(baseline.seed);
      using registered = createModelWorld("heavens-river", {}, baseline.seed);
      expect(fnv1a64(world.serialise())).toBe(fnv1a64(registered.serialise()));
      for (let tick = 1; tick <= baseline.ticks; tick += 1) {
        world.step();
        registered.step();
        // The snapshot is hashed on the first few ticks, where the couplings first act, and every tenth after.
        if (tick <= FIRST_TICKS || tick % CHECK_EVERY === 0) {
          expect(fnv1a64(world.serialise()), `tick ${String(tick)}`).toBe(
            fnv1a64(registered.serialise()),
          );
        }
      }
      const reached = world.metrics();
      expect(Object.keys(reached).toSorted()).toEqual(Object.keys(baseline.metrics).toSorted());
      for (const [name, bits] of Object.entries(baseline.metrics)) {
        expect(bitsOf(reached[name] ?? Number.NaN), name).toBe(bits);
      }
    },
    COMPARISON_BUDGET_MS,
  );

  it("builds the registered model's world from chosen values, and refuses a value outside its range", () => {
    const values = { focusSegment: 1234, riverFlow: 1.5, segments: 3600, surveillance: 0.4 };
    using world = built(CHOSEN.seed, values);
    using registered = createModelWorld("heavens-river", values, CHOSEN.seed);
    world.run(CHOSEN.ticks);
    registered.run(CHOSEN.ticks);
    expect(fnv1a64(world.serialise())).toBe(fnv1a64(registered.serialise()));
    expect(() => built(1, { riverFlow: 3 })).toThrow(RangeError);
    expect(() => built(1, { segments: 100 })).toThrow(RangeError);
    expect(() => built(1, { focusSegment: 1.5 })).toThrow(RangeError);
    expect(() => built(1, { unknown: 1 })).toThrow(RangeError);
  });
});
