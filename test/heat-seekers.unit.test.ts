import { describe, expect, it } from "vitest";
import { heatSeekers, instantiate, resolveValues } from "../src/models/index.ts";
import { heatSeekersWorldSpec } from "../src/models/heat-seekers.ts";
import { resumesIdentically } from "./support/resume.ts";

const SEED_COUNT = 5;
const SEEDS = Array.from({ length: SEED_COUNT }, (_, index) => index + 1);
const TICKS = 150;
const SIZE = 32;
const CENTRE = SIZE / 2;
const SOURCE_HEAT = 100;
const SEEKERS = 0.9;
const ARRIVED = 0.8;
const WANDERERS_AT_MOST = 0.3;
const WARM_GAP = 30;

function run(drive: number, seed: number): Record<string, number> {
  const instance = instantiate(heatSeekers, { drive }, seed);
  instance.world.run(TICKS);

  return instance.metrics();
}

describe("heat seekers", () => {
  it("gathers seekers at the source and leaves wanderers scattered, on every seed", () => {
    const seekers = SEEDS.map((seed) => run(SEEKERS, seed));
    const wanderers = SEEDS.map((seed) => run(0, seed));
    expect(seekers.filter((metrics) => (metrics.nearSource ?? 0) < ARRIVED)).toEqual([]);
    expect(wanderers.filter((metrics) => (metrics.nearSource ?? 0) > WANDERERS_AT_MOST)).toEqual(
      [],
    );
    const gaps = SEEDS.map(
      (_, index) =>
        (seekers[index]?.meanTemperature ?? 0) - (wanderers[index]?.meanTemperature ?? 0),
    );
    expect(gaps.filter((gap) => gap < WARM_GAP)).toEqual([]);
  });

  it("holds the source at its temperature and cools away from it", () => {
    const instance = instantiate(heatSeekers, { bugs: 1 }, 1);
    instance.world.run(TICKS);
    const along = (offset: number): number =>
      instance.world.read("patch", (CENTRE + offset) * SIZE + CENTRE, "heat");
    expect(along(0)).toBe(SOURCE_HEAT);
    const profile = Array.from({ length: CENTRE }, (_, offset) => along(offset));
    expect(profile.every((heat, offset) => offset === 0 || heat < (profile[offset - 1] ?? 0))).toBe(
      true,
    );
    expect(profile.every((heat) => heat >= 0 && heat <= SOURCE_HEAT)).toBe(true);
  });

  it("moves each bug by at most one cell a tick", () => {
    const instance = instantiate(heatSeekers, {}, 1);
    const jumps: number[] = [];
    let previous = Array.from({ length: instance.world.count("bug") }, (_, slot) =>
      instance.world.positionOf("bug", slot),
    );
    for (let tick = 0; tick < TICKS; tick++) {
      instance.world.step();
      const current = previous.map((_, slot) => instance.world.positionOf("bug", slot));
      for (const [slot, [x = 0, y = 0]] of current.entries()) {
        const [px = 0, py = 0] = previous[slot] ?? [];
        const dx = Math.min(Math.abs(x - px), SIZE - Math.abs(x - px));
        const dy = Math.min(Math.abs(y - py), SIZE - Math.abs(y - py));
        if (Math.max(dx, dy) > 1) {
          jumps.push(tick);
        }
      }
      previous = current;
    }
    expect(jumps).toEqual([]);
  });

  it("is deterministic and resumes from a snapshot to the same bytes", () => {
    const seed = 7;
    const first = instantiate(heatSeekers, {}, seed);
    const second = instantiate(heatSeekers, {}, seed);
    first.world.run(TICKS);
    second.world.run(TICKS);
    expect(first.metrics()).toEqual(second.metrics());
    const spec = heatSeekersWorldSpec(resolveValues(heatSeekers, {}), seed);
    expect(
      resumesIdentically(spec, () => instantiate(heatSeekers, {}, seed).world, TICKS, TICKS / 2),
    ).toBe(true);
  });
});
