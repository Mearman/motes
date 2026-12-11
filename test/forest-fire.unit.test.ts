import { describe, expect, it } from "vitest";
import { BURNING, EMPTY, forestFire, forestFireSpec, TREE } from "../src/models/forest-fire.ts";
import { evaluateModel, instantiate, resolveValues } from "../src/models/index.ts";
import type { ModelInstance } from "../src/models/index.ts";
import { metricOf, runWithResume } from "./support/model-runs.ts";

const SIDE = 12;
const SEED_COUNT = 5;
const SEEDS = Array.from({ length: SEED_COUNT }, (_, index) => index + 1);
const RUN_TICKS = 60;
const PAUSE = 25;
const GROWTH_TICKS = 30;
const GROWTH = 0.1;
/** The cell count, which also bounds the ticks a one-spark fire needs to cross the torus. The spark itself is placed, not ignited, so it is not counted as a burn. */
const FULL_BURN_BOUND = SIDE * SIDE;
const STEADY_TICKS = 400;
const STEADY_GROWTH = 0.05;
const STEADY_LIGHTNING = 0.001;
const STEADY_FLOOR = 0.1;
const STEADY_CEILING = 0.95;
const DIAGONAL_CELL = SIDE + 1;
const GAP_CELL = 2;
const ORIGIN = 0;

const BASE = {
  density: 0,
  growth: 0,
  lightning: 0,
  neighbourhood: "von-neumann",
  size: SIDE,
};

function build(extra: Readonly<Record<string, number | string>>, seed: number): ModelInstance {
  return instantiate(forestFire, { ...BASE, ...extra }, seed);
}

function fire(instance: ModelInstance, cell: number): void {
  instance.world.write("cell", cell, "state", BURNING);
}

function stateOf(instance: ModelInstance, cell: number): number {
  return instance.world.read("cell", cell, "state");
}

describe("forest fire", () => {
  it("burns a whole dense forest from one spark and leaves bare ground", () => {
    const failures: number[] = [];
    for (const seed of SEEDS) {
      const instance = build({ density: 1 }, seed);
      fire(instance, ORIGIN);
      instance.world.run(FULL_BURN_BOUND);
      const { burning, burnt, treeFraction } = instance.metrics();
      if (burning !== 0 || treeFraction !== 0 || burnt !== FULL_BURN_BOUND - 1) {
        failures.push(seed);
      }
    }
    expect(failures).toEqual([]);
  });

  it("lets fire cross a diagonal only in a Moore neighbourhood", () => {
    const outcomes = SEEDS.map((seed) => {
      const results: number[] = [];
      for (const neighbourhood of ["von-neumann", "moore"]) {
        const instance = build({ neighbourhood }, seed);
        instance.world.write("cell", ORIGIN, "state", TREE);
        instance.world.write("cell", DIAGONAL_CELL, "state", TREE);
        fire(instance, ORIGIN);
        instance.world.run(GAP_CELL);
        results.push(stateOf(instance, DIAGONAL_CELL));
      }

      return results;
    });
    expect(
      outcomes.filter(([vonNeumann, moore]) => vonNeumann !== TREE || moore !== EMPTY),
    ).toEqual([]);
  });

  it("never lights a forest without lightning or a spark", () => {
    const burnt = SEEDS.map((seed) => {
      const instance = build({ density: 1, growth: GROWTH }, seed);
      instance.world.run(GROWTH_TICKS);

      return instance.metrics();
    });
    expect(burnt.filter((metrics) => metrics.burnt !== 0 || metrics.treeFraction !== 1)).toEqual(
      [],
    );
  });

  it("regrows an empty forest at the growth probability", () => {
    const fractions = SEEDS.map((seed) => {
      const instance = build({ growth: GROWTH }, seed);
      const before = metricOf(instance.metrics(), "treeFraction");
      instance.world.run(GROWTH_TICKS);

      return metricOf(instance.metrics(), "treeFraction") - before;
    });
    expect(fractions.filter((gain) => gain <= 0)).toEqual([]);
  });

  it("keeps a partly forested steady state under growth and lightning", () => {
    const fractions = SEEDS.map((seed) => {
      const instance = build(
        { density: 0.5, growth: STEADY_GROWTH, lightning: STEADY_LIGHTNING },
        seed,
      );
      instance.world.run(STEADY_TICKS);

      return instance.metrics();
    });
    expect(
      fractions.filter(
        (metrics) =>
          metricOf(metrics, "treeFraction") < STEADY_FLOOR ||
          metricOf(metrics, "treeFraction") > STEADY_CEILING ||
          metrics.burnt === 0,
      ),
    ).toEqual([]);
  });

  it("repeats a run exactly from the same seed and differs between seeds", () => {
    const first = evaluateModel(forestFire, {}, SEEDS[0] ?? 0, RUN_TICKS);
    expect(evaluateModel(forestFire, {}, SEEDS[0] ?? 0, RUN_TICKS)).toEqual(first);
    expect(evaluateModel(forestFire, {}, SEEDS[1] ?? 0, RUN_TICKS)).not.toEqual(first);
  });

  it("resumes from a snapshot to exactly the bytes of an uninterrupted run", () => {
    const failures: number[] = [];
    for (const seed of SEEDS) {
      const values = resolveValues(forestFire, { lightning: 0.005, size: SIDE });
      const { resumed, straight } = runWithResume({
        model: forestFire,
        pause: PAUSE,
        seed,
        spec: forestFireSpec(values, seed),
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
