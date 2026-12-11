import { describe, expect, it } from "vitest";
import { createRng, createWorld } from "../src/core/index.ts";
import { flocking, instantiate, resolveValues } from "../src/models/index.ts";
import { flockingWorldSpec } from "../src/models/flocking.ts";
import { meanNearestNeighbour } from "../src/models/torus.ts";
import { resumesIdentically } from "./support/resume.ts";

const SEED_COUNT = 5;
const SEEDS = Array.from({ length: SEED_COUNT }, (_, index) => index + 1);
const TICKS = 100;
const SIZE = 24;
const ALIGN_ONLY = { alignment: 1, cohesion: 0, separation: 0 };
const SEPARATE_ONLY = { alignment: 0, cohesion: 0, separation: 1 };
const POLARISED = 0.9;
const RISE = 0.5;
const CROWD = 40;
const CROWD_ORIGIN = 10;
const CROWD_SIDE = 4;
const SPREAD_TICKS = 40;
const SPREAD_FACTOR = 1.5;
const SPEED_TOLERANCE = 1e-9;

describe("flocking", () => {
  it("aligns a random start when only alignment acts, on every seed", () => {
    const failures: string[] = [];
    for (const seed of SEEDS) {
      const instance = instantiate(flocking, ALIGN_ONLY, seed);
      const before = instance.metrics().polarisation ?? 0;
      instance.world.run(TICKS);
      const after = instance.metrics().polarisation ?? 0;
      if (!(after > POLARISED && after > before + RISE)) {
        failures.push(`seed ${String(seed)}: ${String(before)} -> ${String(after)}`);
      }
    }
    expect(failures).toEqual([]);
  });

  it("spreads a dense start when only separation acts, and not when nothing acts", () => {
    const spreads = (weights: Readonly<Record<string, number>>): number[] =>
      SEEDS.map((seed) => {
        const values = resolveValues(flocking, { ...weights, count: CROWD, size: SIZE });
        const world = createWorld(flockingWorldSpec(values, seed));
        const scatter = createRng(seed);
        for (let index = 0; index < CROWD; index++) {
          const x = CROWD_ORIGIN + scatter.nextFloat() * CROWD_SIDE;
          const y = CROWD_ORIGIN + scatter.nextFloat() * CROWD_SIDE;
          world.spawn("boid", { fields: { x, y }, position: [x, y] });
        }
        const nearest = (): number =>
          meanNearestNeighbour(
            Array.from({ length: CROWD }, (_, slot) => ({
              x: world.read("boid", slot, "x"),
              y: world.read("boid", slot, "y"),
            })),
            SIZE,
          );
        const before = nearest();
        world.run(SPREAD_TICKS);

        return nearest() / before;
      });
    expect(spreads(SEPARATE_ONLY).filter((ratio) => ratio < SPREAD_FACTOR)).toEqual([]);
    expect(spreads({ alignment: 0, cohesion: 0, separation: 0 })).toEqual(SEEDS.map(() => 1));
  });

  it("never exceeds the speed limit and stays on the torus", () => {
    const limit = 0.4;
    const offenders: string[] = [];
    for (const seed of SEEDS) {
      const instance = instantiate(flocking, { size: SIZE, speedLimit: limit }, seed);
      for (let tick = 0; tick < TICKS; tick++) {
        instance.world.step();
        for (let slot = 0; slot < instance.world.count("boid"); slot++) {
          const x = instance.world.read("boid", slot, "x");
          const y = instance.world.read("boid", slot, "y");
          const speed = Math.sqrt(
            instance.world.read("boid", slot, "vx") ** 2 +
              instance.world.read("boid", slot, "vy") ** 2,
          );
          const [px = -1, py = -1] = instance.world.positionOf("boid", slot);
          if (
            speed > limit + SPEED_TOLERANCE ||
            x < 0 ||
            x >= SIZE ||
            y < 0 ||
            y >= SIZE ||
            px !== x ||
            py !== y
          ) {
            offenders.push(`seed ${String(seed)} tick ${String(tick)} slot ${String(slot)}`);
          }
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it("reports finite metrics", () => {
    const metrics = instantiate(flocking, {}, 1).metrics();
    expect(Object.values(metrics).every((value) => Number.isFinite(value))).toBe(true);
    expect(Object.keys(metrics).toSorted()).toEqual([
      "flocks",
      "meanNearestNeighbour",
      "polarisation",
    ]);
  });

  it("is deterministic and resumes from a snapshot to the same bytes", () => {
    const seed = 7;
    const first = instantiate(flocking, {}, seed);
    const second = instantiate(flocking, {}, seed);
    first.world.run(TICKS);
    second.world.run(TICKS);
    expect(first.metrics()).toEqual(second.metrics());
    const spec = flockingWorldSpec(resolveValues(flocking, {}), seed);
    expect(
      resumesIdentically(spec, () => instantiate(flocking, {}, seed).world, TICKS, TICKS / 2),
    ).toBe(true);
  });
});
