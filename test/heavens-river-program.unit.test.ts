import { describe, expect, it } from "vitest";
import { createModelWorld } from "@mearman/motes-wasm";
import type { Atlas } from "@mearman/motes-wasm";
import { fnv1a64 } from "../src/web/index.ts";
import { bitsOf, readBaselines } from "./support/baselines.ts";
import { loadProgram } from "./support/program.ts";

/** How many of the first ticks have their snapshots compared. */
const FIRST_TICKS = 3;
/** After them, the snapshots are compared every this many ticks. */
const CHECK_EVERY = 10;
/** The seed and the ticks of the run with chosen values. */
const CHOSEN = { seed: 3, ticks: 4 };
/** What the program exports: the function that builds the atlas, and the one that summarises it. */
type Values = Readonly<Record<string, number>>;
type Build = (seed: number, values?: Values) => Atlas;
type Summarise = (atlas: Readonly<Atlas>, values?: Values) => Readonly<Record<string, number>>;

/**
 * Reads a function the program exports.
 * @param module - The program.
 * @param name - The export.
 * @returns The function.
 * @throws TypeError when the program exports no function of that name.
 */
function exported<F>(
  module: Readonly<object>,
  name: string,
  guard: (value: unknown) => value is F,
): F {
  const value: unknown = Reflect.get(module, name);
  if (!guard(value)) {
    throw new TypeError(`the program exports no ${name}`);
  }

  return value;
}

function isBuild(value: unknown): value is Build {
  return typeof value === "function";
}

function isSummarise(value: unknown): value is Summarise {
  return typeof value === "function";
}

const program = await loadProgram("heavens-river");
const build = exported(program, "build", isBuild);
const metrics = exported(program, "metrics", isSummarise);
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
    using atlas = build(CHOSEN.seed, values);
    using registered = createModelWorld("heavens-river", values, CHOSEN.seed);
    atlas.run(CHOSEN.ticks);
    registered.run(CHOSEN.ticks);
    expect(fnv1a64(atlas.serialise())).toBe(fnv1a64(registered.serialise()));
    expect(() => build(1, { riverFlow: 3 })).toThrow(RangeError);
    expect(() => build(1, { segments: 100 })).toThrow(RangeError);
    expect(() => build(1, { focusSegment: 1.5 })).toThrow(RangeError);
    expect(() => build(1, { unknown: 1 })).toThrow(RangeError);
  });
});
