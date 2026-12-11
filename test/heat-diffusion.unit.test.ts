import { describe, expect, it } from "vitest";
import {
  evaluateModel,
  heatDiffusion,
  heatDiffusionSpec,
  instantiate,
  resolveValues,
} from "../src/models/index.ts";
import type { ModelInstance } from "../src/models/index.ts";
import { metricOf, runWithResume } from "./support/model-runs.ts";

const SEED_COUNT = 3;
const SEEDS = Array.from({ length: SEED_COUNT }, (_, index) => index + 1);
const SIDE = 10;
const ODD_SIDE = 15;
const EDGE_SIDE = 8;
const TICKS = 80;
const SETTLING_TICKS = 200;
const PAUSE = 30;
const HEAT = 1000;
const SPREAD_FRACTION = 0.01;
const MIRROR_TICKS = 40;
const OPPOSITE_EDGE = EDGE_SIDE - 1;

const BOUNDARIES = ["periodic", "insulating"];
const STARTS = ["spot", "random"];

function build(extra: Readonly<Record<string, number | string>>, seed: number): ModelInstance {
  return instantiate(heatDiffusion, { heat: HEAT, size: SIDE, ...extra }, seed);
}

function temperature(instance: ModelInstance, size: number, x: number, y: number): number {
  return instance.world.read("cell", x + y * size, "temperature");
}

describe("heat diffusion", () => {
  it("conserves the total heat exactly, whatever the start and the boundary", () => {
    const drifted: string[] = [];
    for (const boundary of BOUNDARIES) {
      for (const start of STARTS) {
        for (const seed of SEEDS) {
          const instance = build({ boundary, start }, seed);
          const before = metricOf(instance.metrics(), "total");
          instance.world.run(TICKS);
          if (metricOf(instance.metrics(), "total") !== before) {
            drifted.push(`${boundary} ${start} ${String(seed)}`);
          }
        }
      }
    }
    expect(drifted).toEqual([]);
  });

  it("never raises the maximum nor lowers the minimum", () => {
    const violations: string[] = [];
    for (const boundary of BOUNDARIES) {
      for (const seed of SEEDS) {
        const instance = build({ boundary, start: "random" }, seed);
        let hottest = metricOf(instance.metrics(), "hottest");
        let coolest = metricOf(instance.metrics(), "coolest");
        for (let tick = 0; tick < TICKS; tick++) {
          instance.world.step();
          const nextHottest = metricOf(instance.metrics(), "hottest");
          const nextCoolest = metricOf(instance.metrics(), "coolest");
          if (nextHottest > hottest || nextCoolest < coolest) {
            violations.push(`${boundary} ${String(seed)} tick ${String(tick)}`);
          }
          hottest = nextHottest;
          coolest = nextCoolest;
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it("tends to a uniform state", () => {
    const uneven: string[] = [];
    for (const boundary of BOUNDARIES) {
      for (const start of STARTS) {
        for (const seed of SEEDS) {
          const instance = build({ boundary, start }, seed);
          const initial = instance.metrics();
          instance.world.run(SETTLING_TICKS);
          const settled = instance.metrics();
          if (
            metricOf(settled, "spread") > metricOf(initial, "spread") * SPREAD_FRACTION ||
            metricOf(settled, "hottest") >= metricOf(initial, "hottest") ||
            metricOf(settled, "coolest") <= metricOf(initial, "coolest")
          ) {
            uneven.push(`${boundary} ${start} ${String(seed)}`);
          }
        }
      }
    }
    expect(uneven).toEqual([]);
  });

  it("keeps a centred hot spot symmetric under every reflection", () => {
    const asymmetric: string[] = [];
    for (const boundary of BOUNDARIES) {
      const instance = build({ boundary, size: ODD_SIDE }, 1);
      instance.world.run(MIRROR_TICKS);
      const last = ODD_SIDE - 1;
      for (let y = 0; y < ODD_SIDE; y++) {
        for (let x = 0; x < ODD_SIDE; x++) {
          const here = temperature(instance, ODD_SIDE, x, y);
          if (
            here !== temperature(instance, ODD_SIDE, last - x, y) ||
            here !== temperature(instance, ODD_SIDE, x, last - y) ||
            here !== temperature(instance, ODD_SIDE, y, x)
          ) {
            asymmetric.push(`${boundary} ${String(x)},${String(y)}`);
          }
        }
      }
    }
    expect(asymmetric).toEqual([]);
  });

  it("moves no heat when the conductivity is zero", () => {
    const instance = build({ conductivity: 0 }, 1);
    const before = instance.metrics();
    instance.world.run(TICKS);
    expect(instance.metrics()).toEqual(before);
  });

  it("wraps heat across the edge only with a periodic boundary", () => {
    const reached = BOUNDARIES.map((boundary) => {
      const instance = build({ boundary, size: EDGE_SIDE, start: "spot" }, 1);
      instance.world.write("cell", 0, "temperature", HEAT);
      instance.world.write("cell", Math.floor(EDGE_SIDE / 2) * (EDGE_SIDE + 1), "temperature", 0);
      instance.world.step();

      return temperature(instance, EDGE_SIDE, OPPOSITE_EDGE, 0);
    });
    expect(reached[0]).toBeGreaterThan(0);
    expect(reached[1]).toBe(0);
  });

  it("repeats a run exactly from the same seed and differs between seeds", () => {
    const values = { start: "random" };
    const first = evaluateModel(heatDiffusion, values, SEEDS[0] ?? 0, TICKS);
    expect(evaluateModel(heatDiffusion, values, SEEDS[0] ?? 0, TICKS)).toEqual(first);
    expect(evaluateModel(heatDiffusion, values, SEEDS[1] ?? 0, TICKS)).not.toEqual(first);
  });

  it("resumes from a snapshot to exactly the bytes of an uninterrupted run", () => {
    const failures: number[] = [];
    for (const seed of SEEDS) {
      const values = resolveValues(heatDiffusion, { start: "random" });
      const { resumed, straight } = runWithResume({
        model: heatDiffusion,
        pause: PAUSE,
        seed,
        spec: heatDiffusionSpec(values, seed),
        ticks: TICKS,
        values,
      });
      if (Array.from(resumed).join() !== Array.from(straight).join()) {
        failures.push(seed);
      }
    }
    expect(failures).toEqual([]);
  });
});
