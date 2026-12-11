import { describe, expect, it } from "vitest";
import { instantiate, resolveValues, slimeMould } from "../src/models/index.ts";
import { slimeMouldWorldSpec } from "../src/models/slime-mould.ts";
import { resumesIdentically } from "./support/resume.ts";

const SEED_COUNT = 5;
const SEEDS = Array.from({ length: SEED_COUNT }, (_, index) => index + 1);
const TICKS = 200;
const SIZE = 32;
const CELLS = 80;
const SENSITIVE = 0.5;
const GATHERED = 0.1;
const CLOSE_BY = 0.5;
const STILL_SPREAD = 0.9;
const EXACTLY = 6;
const EVAPORATING = 0.05;
const DEPOSITED_TICKS = 50;

function change(sensitivity: number, seed: number): { aggregate: number; closeness: number } {
  const instance = instantiate(slimeMould, { sensitivity }, seed);
  const before = instance.metrics();
  instance.world.run(TICKS);
  const after = instance.metrics();

  return {
    aggregate: (after.largestAggregate ?? 0) - (before.largestAggregate ?? 0),
    closeness: (after.meanNearestNeighbour ?? 0) / (before.meanNearestNeighbour ?? 1),
  };
}

describe("slime mould", () => {
  it("aggregates above the critical sensitivity, on every seed", () => {
    const runs = SEEDS.map((seed) => change(SENSITIVE, seed));
    expect(runs.filter((run) => run.aggregate < GATHERED || run.closeness > CLOSE_BY)).toEqual([]);
  });

  it("does not aggregate at zero sensitivity, on any seed", () => {
    const runs = SEEDS.map((seed) => change(0, seed));
    expect(
      runs.filter((run) => run.aggregate > GATHERED / 2 || run.closeness < STILL_SPREAD),
    ).toEqual([]);
  });

  it("deposits exactly the chosen amount for each cell every tick when nothing evaporates", () => {
    const deposit = 0.5;
    const instance = instantiate(slimeMould, { deposit, evaporation: 0 }, 1);
    instance.world.run(DEPOSITED_TICKS);
    expect(instance.world.total("patch", "chemical")).toBeCloseTo(
      deposit * CELLS * DEPOSITED_TICKS,
      EXACTLY,
    );
  });

  it("loses chemical to evaporation", () => {
    const total = (evaporation: number): number => {
      const instance = instantiate(slimeMould, { evaporation }, 1);
      instance.world.run(DEPOSITED_TICKS);

      return instance.world.total("patch", "chemical");
    };
    expect(total(EVAPORATING)).toBeLessThan(total(0) / 2);
  });

  it("keeps every cell on the torus, moving at most one patch a tick", () => {
    const instance = instantiate(slimeMould, {}, 1);
    const offenders: number[] = [];
    let previous = Array.from({ length: CELLS }, (_, slot) =>
      instance.world.positionOf("slime", slot),
    );
    for (let tick = 0; tick < DEPOSITED_TICKS; tick++) {
      instance.world.step();
      const current = previous.map((_, slot) => instance.world.positionOf("slime", slot));
      for (const [slot, [x = 0, y = 0]] of current.entries()) {
        const [px = 0, py = 0] = previous[slot] ?? [];
        const dx = Math.min(Math.abs(x - px), SIZE - Math.abs(x - px));
        const dy = Math.min(Math.abs(y - py), SIZE - Math.abs(y - py));
        if (Math.max(dx, dy) > 1 || x < 0 || x >= SIZE || y < 0 || y >= SIZE) {
          offenders.push(tick);
        }
      }
      previous = current;
    }
    expect(offenders).toEqual([]);
  });

  it("is deterministic and resumes from a snapshot to the same bytes", () => {
    const seed = 7;
    const first = instantiate(slimeMould, {}, seed);
    const second = instantiate(slimeMould, {}, seed);
    first.world.run(TICKS);
    second.world.run(TICKS);
    expect(first.metrics()).toEqual(second.metrics());
    const spec = slimeMouldWorldSpec(resolveValues(slimeMould, {}), seed);
    expect(
      resumesIdentically(spec, () => instantiate(slimeMould, {}, seed).world, TICKS, TICKS / 2),
    ).toBe(true);
  });
});
