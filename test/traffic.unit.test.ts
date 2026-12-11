import { describe, expect, it } from "vitest";
import { instantiate, resolveValues, traffic } from "../src/models/index.ts";
import { trafficWorldSpec } from "../src/models/traffic.ts";
import { resumesIdentically } from "./support/resume.ts";

const SEED_COUNT = 5;
const SEEDS = Array.from({ length: SEED_COUNT }, (_, index) => index + 1);
const WARM_UP = 200;
const AVERAGED = 50;
const LOW_DENSITY = 0.05;
const CRITICAL_DENSITY = 0.12;
const HIGH_DENSITY = 0.6;
const MAX_SPEED = 5;
const RING = 60;
const SLOWDOWN = 0.3;
const RISE = 1.5;
const FALL = 0.7;
const HALF = 0.5;
const MARGIN = 0.2;
const PRECISION = 12;
const RING_DENSITY = 0.3;
const RING_TICKS = 80;

function averageFlow(density: number, slowdown: number): number {
  let total = 0;
  for (const seed of SEEDS) {
    const instance = instantiate(traffic, { density, slowdown }, seed);
    instance.world.run(WARM_UP);
    for (let tick = 0; tick < AVERAGED; tick++) {
      instance.world.step();
      total += instance.metrics().flow ?? 0;
    }
  }

  return total / (SEEDS.length * AVERAGED);
}

function labelsAround(instance: ReturnType<typeof instantiate>): number[] {
  const found: number[] = [];
  for (let cell = 0; cell < instance.space.cellCount; cell++) {
    const label = instance.world.read("road", cell, "label");
    if (label > 0) {
      found.push(label);
    }
  }

  return found;
}

describe("traffic", () => {
  it("traces the fundamental diagram: flow rises with density, then falls", () => {
    const low = averageFlow(LOW_DENSITY, SLOWDOWN);
    const critical = averageFlow(CRITICAL_DENSITY, SLOWDOWN);
    const high = averageFlow(HIGH_DENSITY, SLOWDOWN);
    expect(critical).toBeGreaterThan(low * RISE);
    expect(high).toBeLessThan(critical * FALL);
  });

  it("has no jams without random slowdown at low density", () => {
    const jams = SEEDS.map((seed) => {
      const instance = instantiate(traffic, { density: LOW_DENSITY, slowdown: 0 }, seed);
      instance.world.run(WARM_UP);

      return instance.metrics().jams;
    });
    expect(jams).toEqual(SEEDS.map(() => 0));
  });

  it("lets cars reach the speed limit on an open road only without random slowdown", () => {
    const speeds = (slowdown: number): number[] =>
      SEEDS.map((seed) => {
        const instance = instantiate(traffic, { density: LOW_DENSITY, slowdown }, seed);
        instance.world.run(WARM_UP);

        return instance.metrics().meanSpeed ?? 0;
      });
    expect(speeds(0)).toEqual(SEEDS.map(() => MAX_SPEED));
    const slowed = speeds(HALF);
    expect(slowed.filter((speed) => speed > MAX_SPEED - MARGIN)).toEqual([]);
  });

  it("makes jams at high density", () => {
    const instance = instantiate(traffic, { density: HIGH_DENSITY }, 1);
    instance.world.run(WARM_UP);
    expect(instance.metrics().jams).toBeGreaterThan(0);
  });

  it("keeps every car, in the same order, one to a cell", () => {
    const problems: string[] = [];
    for (const seed of SEEDS) {
      const instance = instantiate(traffic, { density: RING_DENSITY, length: RING }, seed);
      const cars = instance.metrics().cars ?? 0;
      for (let tick = 0; tick < RING_TICKS; tick++) {
        instance.world.step();
        const labels = labelsAround(instance);
        const ordered = labels.every(
          (label, index) => (labels[(index + 1) % labels.length] ?? 0) === (label % cars) + 1,
        );
        if (labels.length !== cars || !ordered) {
          problems.push(`seed ${String(seed)} tick ${String(tick)}`);
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it("reports cars, flow, jams and mean speed consistently", () => {
    const instance = instantiate(traffic, { density: RING_DENSITY, length: RING }, 1);
    instance.world.run(RING_TICKS);
    const { cars = 0, flow = 0, jams = 0, meanSpeed = 0 } = instance.metrics();
    expect(cars).toBe(Math.round(RING_DENSITY * RING));
    expect(flow).toBeCloseTo((cars * meanSpeed) / RING, PRECISION);
    expect(jams).toBeLessThanOrEqual(cars);
  });

  it("is deterministic and resumes from a snapshot to the same bytes", () => {
    const seed = 7;
    const first = instantiate(traffic, {}, seed);
    const second = instantiate(traffic, {}, seed);
    first.world.run(WARM_UP);
    second.world.run(WARM_UP);
    expect(first.metrics()).toEqual(second.metrics());
    const spec = trafficWorldSpec(resolveValues(traffic, {}), seed);
    expect(
      resumesIdentically(spec, () => instantiate(traffic, {}, seed).world, WARM_UP, WARM_UP / 2),
    ).toBe(true);
  });
});
