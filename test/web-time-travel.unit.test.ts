import { describe, expect, it } from "vitest";
import { createModelWorld, createRng } from "@mearman/motes-wasm";
import { createTimeTravel } from "../src/web/time-travel.ts";
import { seeded } from "./support/rich-world.ts";
import type { TravelInstance } from "../src/web/time-travel.ts";
import { budgetFor } from "./support/test-budget.ts";

const SEED = 7;
const FINAL_TICK = 80;
const INTERVAL = 5;
const LIFE_SIZE = 12;
const LIFE_DENSITY = 0.4;
const RANDOM_SEEKS = 120;
const ROOMY_BUDGET = 1e9;
const SNAPSHOTS_AFFORDED = 4;
const THINNING_TICKS = 70;
const TWO_STEPS = 2;
const FRACTIONAL_TICK = 1.5;
/** The budgets a random-order test seeks under: roomy, a few snapshots, none. */
const BUDGETS_SOUGHT = 3;
/** What one tick of either world costs on an idle host in milliseconds, taken as the slowest of repeated runs there: a seek replays ticks from the nearest snapshot and compares the bytes of the tick it lands on. */
const MS_PER_TICK = 5;

function richInstance(): TravelInstance {
  const world = seeded(SEED);

  return { metrics: () => ({ walkers: world.count("walker") }), world };
}

function lifeInstance(): TravelInstance {
  const world = createModelWorld("life", { density: LIFE_DENSITY, size: LIFE_SIZE }, SEED);

  return {
    metrics: () => world.metrics(),
    world: {
      load: (bytes) => {
        world.restore(bytes);
      },
      serialise: () => world.serialise(),
      step: () => {
        world.step();
      },
      get tick() {
        return world.tick;
      },
    },
  };
}

/** The bytes and metrics of a straight run at every tick from 0 to the final one. */
function straight(build: () => TravelInstance): {
  bytes: number[][];
  metrics: Record<string, number>[];
} {
  const instance = build();
  const bytes = [Array.from(instance.world.serialise())];
  const metrics = [instance.metrics()];
  for (let tick = 1; tick <= FINAL_TICK; tick++) {
    instance.world.step();
    bytes.push(Array.from(instance.world.serialise()));
    metrics.push(instance.metrics());
  }

  return { bytes, metrics };
}

describe.each([
  ["a world with free motes, conserved transfers and sequential shuffles", richInstance],
  ["life", lifeInstance],
])("time travel over %s", (_name, build) => {
  const reference = straight(build);

  function bytesNow(run: { readonly instance: TravelInstance }): number[] {
    return Array.from(run.instance.world.serialise());
  }

  it(
    "seeks forwards to the bytes of a straight run",
    { timeout: budgetFor(FINAL_TICK, MS_PER_TICK) },
    () => {
      const run = createTimeTravel({ budgetBytes: ROOMY_BUDGET, build, interval: INTERVAL });
      for (let tick = 0; tick <= FINAL_TICK; tick += INTERVAL + 1) {
        run.seek(tick);
        expect(run.tick).toBe(tick);
        expect(bytesNow(run)).toEqual(reference.bytes[tick]);
      }
    },
  );

  it("seeks backwards to the bytes of a straight run, and on again", () => {
    const run = createTimeTravel({ budgetBytes: ROOMY_BUDGET, build, interval: INTERVAL });
    run.seek(FINAL_TICK);
    for (let tick = FINAL_TICK; tick >= 0; tick -= INTERVAL + 1) {
      run.seek(tick);
      expect(bytesNow(run)).toEqual(reference.bytes[tick]);
    }
    run.seek(0);
    run.run(INTERVAL);
    expect(bytesNow(run)).toEqual(reference.bytes[INTERVAL]);
  });

  it(
    "seeks to ticks in random order, with and without thinning",
    { timeout: budgetFor(BUDGETS_SOUGHT * RANDOM_SEEKS, MS_PER_TICK) },
    () => {
      const [first] = reference.bytes;
      const snapshotSize = first?.length ?? 0;
      for (const budgetBytes of [ROOMY_BUDGET, snapshotSize * SNAPSHOTS_AFFORDED, 0]) {
        const run = createTimeTravel({ budgetBytes, build, interval: INTERVAL });
        const rng = createRng(SEED);
        for (let round = 0; round < RANDOM_SEEKS; round++) {
          const tick = rng.nextInt(FINAL_TICK + 1);
          run.seek(tick);
          expect(bytesNow(run)).toEqual(reference.bytes[tick]);
        }
      }
    },
  );

  it(
    "keeps coverage and the budget when it thins",
    { timeout: budgetFor(THINNING_TICKS, MS_PER_TICK) },
    () => {
      const [first] = reference.bytes;
      const snapshotSize = first?.length ?? 0;
      const budgetBytes = snapshotSize * SNAPSHOTS_AFFORDED;
      const run = createTimeTravel({ budgetBytes, build, interval: INTERVAL });
      run.run(THINNING_TICKS);
      expect(run.spacing).toBeGreaterThan(INTERVAL);
      expect(run.snapshotBytes).toBeLessThanOrEqual(budgetBytes + snapshotSize);
      const ticks = run.snapshotTicks;
      expect(ticks[0]).toBe(0);
      for (const tick of ticks.slice(1)) {
        expect(tick % run.spacing).toBe(0);
      }
      for (const [index, tick] of ticks.entries()) {
        expect(ticks[index + 1] ?? tick + run.spacing).toBe(tick + run.spacing);
      }
      expect(THINNING_TICKS - (ticks.at(-1) ?? 0)).toBeLessThan(TWO_STEPS * run.spacing);
    },
  );

  it("gives the snapshot at a tick before or after its own without moving", () => {
    const run = createTimeTravel({ budgetBytes: ROOMY_BUDGET, build, interval: INTERVAL });
    const here = INTERVAL + 1;
    run.seek(here);
    for (const tick of [0, here - 1, here, FINAL_TICK]) {
      expect(Array.from(run.snapshotAt(tick))).toEqual(reference.bytes[tick]);
      expect(run.tick).toBe(here);
      expect(bytesNow(run)).toEqual(reference.bytes[here]);
    }
    expect(() => run.snapshotAt(-1)).toThrow(RangeError);
    expect(run.tick).toBe(here);
  });

  it("stays at the tick before one that throws, in the state it had there", () => {
    let fails = false;
    const run = createTimeTravel({
      budgetBytes: ROOMY_BUDGET,
      build: () => {
        const { metrics, world } = build();

        return {
          metrics,
          world: {
            load: (bytes) => {
              world.load(bytes);
            },
            serialise: () => world.serialise(),
            step: () => {
              world.step();
              if (fails) {
                fails = false;
                throw new Error("half way");
              }
            },
            get tick() {
              return world.tick;
            },
          },
        };
      },
      interval: INTERVAL,
    });
    const here = INTERVAL + 1;
    run.seek(here);
    fails = true;
    expect(() => {
      run.step();
    }).toThrow("half way");
    expect(run.tick).toBe(here);
    expect(bytesNow(run)).toEqual(reference.bytes[here]);
    expect(run.history).toHaveLength(here + 1);
    run.step();
    expect(bytesNow(run)).toEqual(reference.bytes[here + 1]);
  });

  it("records the metrics of every tick reached, whatever order they were reached in", () => {
    const run = createTimeTravel({ budgetBytes: ROOMY_BUDGET, build, interval: INTERVAL });
    run.seek(FINAL_TICK);
    run.seek(INTERVAL);
    run.seek(FINAL_TICK / TWO_STEPS);
    expect(run.history).toHaveLength(FINAL_TICK + 1);
    expect(run.history).toEqual(reference.metrics);
    expect(run.instance.metrics()).toEqual(reference.metrics[FINAL_TICK / TWO_STEPS]);
  });

  it("builds once and rejects an invalid tick or setting", () => {
    let builds = 0;
    const counting = (): TravelInstance => {
      builds += 1;

      return build();
    };
    const run = createTimeTravel({
      budgetBytes: ROOMY_BUDGET,
      build: counting,
      interval: INTERVAL,
    });
    run.seek(INTERVAL * TWO_STEPS);
    run.seek(0);
    expect(builds).toBe(1);
    expect(() => {
      run.seek(-1);
    }).toThrow(RangeError);
    expect(() => {
      run.seek(FRACTIONAL_TICK);
    }).toThrow(RangeError);
    expect(() => createTimeTravel({ budgetBytes: ROOMY_BUDGET, build, interval: 0 })).toThrow(
      RangeError,
    );
    expect(() => createTimeTravel({ budgetBytes: -1, build, interval: INTERVAL })).toThrow(
      RangeError,
    );
  });
});
