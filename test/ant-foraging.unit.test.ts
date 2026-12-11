import { describe, expect, it } from "vitest";
import { antForaging, instantiate, resolveValues } from "../src/models/index.ts";
import { antForagingWorldSpec } from "../src/models/ant-foraging.ts";
import { resumesIdentically } from "./support/resume.ts";

const SEED_COUNT = 5;
const SEEDS = Array.from({ length: SEED_COUNT }, (_, index) => index + 1);
const TICKS = 300;
const SIZE = 32;
const PILES = 3;
const PILE_CELLS = 9;
const FOOD_PER_CELL = 5;
const INITIAL_FOOD = PILES * PILE_CELLS * FOOD_PER_CELL;
const CROWD = 60;
const CROWDED_TICKS = 150;
/** The pheromone must at least double what unaided search brings home. */
const DEPOSIT = 10;
const ADVANTAGE = 2;

function collected(deposit: number, seed: number): number {
  const instance = instantiate(antForaging, { deposit }, seed);
  instance.world.run(TICKS);

  return instance.metrics().foodInNest ?? 0;
}

describe("ant foraging", () => {
  it("brings home more food with the pheromone than without it, on every seed", () => {
    const withTrail = SEEDS.map((seed) => collected(DEPOSIT, seed));
    const without = SEEDS.map((seed) => collected(0, seed));
    const total = (counts: readonly number[]): number =>
      counts.reduce((sum, count) => sum + count, 0);
    expect(total(withTrail)).toBeGreaterThan(ADVANTAGE * total(without));
    expect(withTrail.filter((count, index) => count <= (without[index] ?? 0))).toEqual([]);
  });

  it("lays no pheromone when the deposit is zero", () => {
    const instance = instantiate(antForaging, { deposit: 0 }, 1);
    instance.world.run(TICKS);
    expect(instance.world.total("patch", "chemical")).toBe(0);
  });

  it("conserves food exactly: in the nest, carried and on the ground always add up", () => {
    const problems: string[] = [];
    for (const seed of SEEDS) {
      // One unit a cell and many ants make several ants reach the same unit in a tick.
      const instance = instantiate(antForaging, { ants: CROWD, food: 1 }, seed);
      const piles = instance.world.total("patch", "food");
      for (let tick = 0; tick < CROWDED_TICKS; tick++) {
        instance.world.step();
        const { foodCarried = 0, foodInNest = 0, foodRemaining = 0 } = instance.metrics();
        let ground = 0;
        let negative = 0;
        for (let cell = 0; cell < SIZE * SIZE; cell++) {
          const food = instance.world.read("patch", cell, "food");
          ground += food;
          negative += food < 0 ? 1 : 0;
        }
        if (
          foodInNest + foodRemaining !== piles ||
          ground + foodCarried !== foodRemaining ||
          negative > 0
        ) {
          problems.push(`seed ${String(seed)} tick ${String(tick)}`);
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it("starts with every unit of food on the ground", () => {
    const instance = instantiate(antForaging, {}, 1);
    expect(instance.metrics()).toEqual({
      foodCarried: 0,
      foodInNest: 0,
      foodRemaining: INITIAL_FOOD,
    });
  });

  it("is deterministic and resumes from a snapshot to the same bytes", () => {
    const seed = 7;
    const first = instantiate(antForaging, {}, seed);
    const second = instantiate(antForaging, {}, seed);
    first.world.run(TICKS);
    second.world.run(TICKS);
    expect(first.metrics()).toEqual(second.metrics());
    const spec = antForagingWorldSpec(resolveValues(antForaging, {}), seed);
    expect(
      resumesIdentically(spec, () => instantiate(antForaging, {}, seed).world, TICKS, TICKS / 2),
    ).toBe(true);
  });
});
