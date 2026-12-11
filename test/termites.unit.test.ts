import { describe, expect, it } from "vitest";
import { instantiate, resolveValues, termites } from "../src/models/index.ts";
import { termitesWorldSpec } from "../src/models/termites.ts";
import { resumesIdentically } from "./support/resume.ts";

const SEED_COUNT = 5;
const SEEDS = Array.from({ length: SEED_COUNT }, (_, index) => index + 1);
const TICKS = 200;
const SIZE = 24;
const FEWER = 0.7;
const LARGER = 1.3;

describe("termites", () => {
  it("gathers the chips into fewer, larger piles, on every seed", () => {
    const stalled: string[] = [];
    for (const seed of SEEDS) {
      const instance = instantiate(termites, {}, seed);
      const before = instance.metrics();
      instance.world.run(TICKS);
      const after = instance.metrics();
      if (
        !((after.clusters ?? 0) < (before.clusters ?? 0) * FEWER) ||
        !((after.meanPileSize ?? 0) > (before.meanPileSize ?? 0) * LARGER)
      ) {
        stalled.push(`seed ${String(seed)}: ${JSON.stringify(before)} -> ${JSON.stringify(after)}`);
      }
    }
    expect(stalled).toEqual([]);
  });

  it("neither loses nor makes a chip, and never stacks two on a cell", () => {
    const problems: string[] = [];
    for (const seed of SEEDS) {
      const instance = instantiate(termites, {}, seed);
      const chips = instance.metrics().chips;
      for (let tick = 0; tick < TICKS; tick++) {
        instance.world.step();
        const held = instance.world.total("termite", "carrying");
        const ground = instance.world.total("patch", "chip");
        let stacked = 0;
        for (let cell = 0; cell < SIZE * SIZE; cell++) {
          stacked += instance.world.read("patch", cell, "chip") > 1 ? 1 : 0;
        }
        if (held + ground !== chips || stacked > 0) {
          problems.push(`seed ${String(seed)} tick ${String(tick)}`);
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it("holds still when there are no chips", () => {
    const instance = instantiate(termites, { density: 0 }, 1);
    instance.world.run(TICKS);
    expect(instance.metrics()).toEqual({ chips: 0, clusters: 0, meanPileSize: 0 });
  });

  it("is deterministic and resumes from a snapshot to the same bytes", () => {
    const seed = 7;
    const first = instantiate(termites, {}, seed);
    const second = instantiate(termites, {}, seed);
    first.world.run(TICKS);
    second.world.run(TICKS);
    expect(first.metrics()).toEqual(second.metrics());
    const spec = termitesWorldSpec(resolveValues(termites, {}), seed);
    expect(
      resumesIdentically(spec, () => instantiate(termites, {}, seed).world, TICKS, TICKS / 2),
    ).toBe(true);
  });
});
