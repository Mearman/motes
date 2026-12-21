import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createModelWorld } from "@mearman/motes-wasm";
import type { ModelWorld } from "@mearman/motes-wasm";
import { fnv1a64 } from "../src/web/index.ts";
import { bitsOf, readBaselines } from "./support/baselines.ts";
import { corpusCases, isModelWorld, loadTypeScript } from "./support/printed-corpus.ts";
import { msPerTick } from "./support/model-costs.ts";
import { budgetFor } from "./support/test-budget.ts";

/** How many of the first ticks have their snapshots compared. */
const FIRST_TICKS = 3;
/** After them, the snapshots are compared every this many ticks. */
const CHECK_EVERY = 10;
/** The seed, the ticks and the values of the run with chosen values. */
const CHOSEN = {
  seed: 3,
  ticks: 4,
  values: { focusSegment: 1234, riverFlow: 1.5, segments: 3600, surveillance: 0.4 },
};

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

/** How many worlds the comparison steps for each tick: the printed template and the registered model. */
const WORLDS_STEPPED = 2;
/** How many times the engine's own cost of a tick the comparison costs for each tick of each world it steps, taken as the slowest of repeated runs on an idle host: stepping is most of it, so hashing fewer ticks would not change the budget's shape. */
const COMPARISON_FACTOR = 1.5;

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
    {
      timeout: budgetFor(
        baseline.ticks * WORLDS_STEPPED,
        msPerTick("heavens-river") * COMPARISON_FACTOR,
      ),
    },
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
  );

  it(
    "builds the registered model's world from chosen values, and refuses a value outside its range",
    {
      timeout: budgetFor(
        CHOSEN.ticks * WORLDS_STEPPED,
        msPerTick("heavens-river") * COMPARISON_FACTOR,
      ),
    },
    () => {
      using world = built(CHOSEN.seed, CHOSEN.values);
      using registered = createModelWorld("heavens-river", CHOSEN.values, CHOSEN.seed);
      world.run(CHOSEN.ticks);
      registered.run(CHOSEN.ticks);
      expect(fnv1a64(world.serialise())).toBe(fnv1a64(registered.serialise()));
      expect(() => built(1, { riverFlow: 3 })).toThrow(RangeError);
      expect(() => built(1, { segments: 100 })).toThrow(RangeError);
      expect(() => built(1, { focusSegment: 1.5 })).toThrow(RangeError);
      expect(() => built(1, { unknown: 1 })).toThrow(RangeError);
    },
  );
});
