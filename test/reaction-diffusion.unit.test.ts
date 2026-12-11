import { describe, expect, it } from "vitest";
import {
  evaluateModel,
  instantiate,
  reactionDiffusion,
  reactionDiffusionSpec,
  resolveValues,
  SPOTS_FEED,
  SPOTS_KILL,
  STRIPES_FEED,
  STRIPES_KILL,
} from "../src/models/index.ts";
import type { ModelInstance } from "../src/models/index.ts";
import { metricOf, runWithResume } from "./support/model-runs.ts";

const SIDE = 32;
const CELLS = SIDE * SIDE;
const SEEDS = [1, 2];
const FIXED_POINT_TICKS = 40;
const PATTERN_TICKS = 500;
const RUN_TICKS = 100;
const PAUSE = 40;
const VARIANCE_GAIN = 2;
const UPPER_BOUND = 1;
/** The share of cells above half the largest v that separates a few compact spots from bands covering much of the field. */
const SPOTS_SHARE_CEILING = 0.2;
const STRIPES_SHARE_FLOOR = 0.35;

const REGIMES = [
  { feed: SPOTS_FEED, kill: SPOTS_KILL },
  { feed: STRIPES_FEED, kill: STRIPES_KILL },
];

function build(feed: number, kill: number, seed: number): ModelInstance {
  return instantiate(reactionDiffusion, { feed, kill, size: SIDE }, seed);
}

interface Pattern {
  readonly regime: (typeof REGIMES)[number];
  readonly before: number;
  readonly after: number;
  readonly instance: ModelInstance;
}

let patterns: Pattern[] | undefined;

/** Every regime run for every seed once, shared by the checks that read the grown pattern. */
function grown(): Pattern[] {
  patterns ??= REGIMES.flatMap((regime) =>
    SEEDS.map((seed) => {
      const instance = build(regime.feed, regime.kill, seed);
      const before = metricOf(instance.metrics(), "varianceV");
      instance.world.run(PATTERN_TICKS);

      return { after: metricOf(instance.metrics(), "varianceV"), before, instance, regime };
    }),
  );

  return patterns;
}

function highShare(instance: ModelInstance): number {
  const v = column(instance, "v");
  const half = Math.max(...v) / 2;

  return v.filter((value) => value > half).length / CELLS;
}

function column(instance: ModelInstance, field: string): number[] {
  return Array.from({ length: CELLS }, (_, cell) => instance.world.read("cell", cell, field));
}

describe("reaction-diffusion", () => {
  it("leaves the trivial state (u = 1, v = 0 everywhere) exactly where it is", () => {
    const moved: string[] = [];
    for (const { feed, kill } of REGIMES) {
      for (const seed of SEEDS) {
        const instance = build(feed, kill, seed);
        for (let cell = 0; cell < CELLS; cell++) {
          instance.world.write("cell", cell, "u", 1);
          instance.world.write("cell", cell, "v", 0);
        }
        instance.world.run(FIXED_POINT_TICKS);
        if (
          column(instance, "u").some((u) => u !== 1) ||
          column(instance, "v").some((v) => v !== 0)
        ) {
          moved.push(`${String(feed)} ${String(seed)}`);
        }
      }
    }
    expect(moved).toEqual([]);
  });

  it("grows a pattern from the seeded square at the spot-forming rates", () => {
    const flat = grown().filter(
      ({ after, before, regime }) => regime.feed === SPOTS_FEED && after < before * VARIANCE_GAIN,
    );
    expect(flat).toEqual([]);
  });

  it("keeps a few compact spots at the spot-forming rates and bands over much of the field at the stripe-forming rates", () => {
    const wrong = grown().filter(({ instance, regime }) =>
      regime.feed === SPOTS_FEED
        ? highShare(instance) > SPOTS_SHARE_CEILING
        : highShare(instance) < STRIPES_SHARE_FLOOR,
    );
    expect(wrong.map(({ regime }) => regime)).toEqual([]);
  });

  it("keeps both substances within their physical range", () => {
    const outside = grown().filter(({ instance }) =>
      [...column(instance, "u"), ...column(instance, "v")].some(
        (value) => !(value >= 0 && value <= UPPER_BOUND),
      ),
    );
    expect(outside.map(({ regime }) => regime)).toEqual([]);
  });

  it("starts with the seeded square of v inside a field of u only", () => {
    const instance = build(SPOTS_FEED, SPOTS_KILL, SEEDS[0] ?? 0);
    const v = column(instance, "v");
    const seeded = v.filter((value) => value > 0).length;
    expect(seeded).toBeGreaterThan(0);
    expect(seeded).toBeLessThan(CELLS / 2);
    expect(column(instance, "u").filter((value) => value === 1).length).toBe(CELLS - seeded);
    expect(metricOf(instance.metrics(), "meanV")).toBeGreaterThan(0);
  });

  it("repeats a run exactly from the same seed and differs between seeds", () => {
    const first = evaluateModel(reactionDiffusion, {}, SEEDS[0] ?? 0, RUN_TICKS);
    expect(evaluateModel(reactionDiffusion, {}, SEEDS[0] ?? 0, RUN_TICKS)).toEqual(first);
    expect(evaluateModel(reactionDiffusion, {}, SEEDS[1] ?? 0, RUN_TICKS)).not.toEqual(first);
  });

  it("resumes from a snapshot to exactly the bytes of an uninterrupted run", () => {
    const failures: number[] = [];
    for (const seed of SEEDS) {
      const values = resolveValues(reactionDiffusion, { size: SIDE });
      const { resumed, straight } = runWithResume({
        model: reactionDiffusion,
        pause: PAUSE,
        seed,
        spec: reactionDiffusionSpec(values, seed),
        ticks: RUN_TICKS,
        values,
      });
      if (Array.from(resumed).join() !== Array.from(straight).join()) {
        failures.push(seed);
      }
    }
    expect(failures).toEqual([]);
  });
});
