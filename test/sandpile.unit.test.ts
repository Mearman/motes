import { describe, expect, it } from "vitest";
import { createRng } from "../src/core/index.ts";
import {
  evaluateModel,
  instantiate,
  pileCell,
  RESERVOIR_CELL,
  RESERVOIR_GRAINS,
  resolveValues,
  sandpile,
  sandpileSpec,
  TOPPLING_THRESHOLD,
} from "../src/models/index.ts";
import type { ModelInstance } from "../src/models/index.ts";
import { metricOf, runWithResume } from "./support/model-runs.ts";

const SEED_COUNT = 5;
const SEEDS = Array.from({ length: SEED_COUNT }, (_, index) => index + 1);
const SIDE = 7;
const SMALL_SIDE = 5;
const CENTRE = 2;
const RUN_TICKS = 300;
const PAUSE = 120;
const CRITICAL_SIDE = 6;
const CRITICAL_TICKS = 1000;
const MIN_MEAN_HEIGHT = 1.5;
const MAX_STABLE_HEIGHT = TOPPLING_THRESHOLD - 1;
/** The most grains a start of the abelian check places on one cell, and the cap on the ticks of a relaxation. */
const MAX_PLACED = 7;
const RELAX_CAP = 100_000;
const SINK_NEIGHBOURS = 2;
const MIRROR_TICKS = 200;

function build(size: number, seed: number, drive = "random"): ModelInstance {
  return instantiate(sandpile, { drive, size }, seed);
}

function height(instance: ModelInstance, size: number, x: number, y: number): number {
  return instance.world.read("cell", pileCell(size, x, y), "grains");
}

function heights(instance: ModelInstance, size: number): number[] {
  return Array.from({ length: size * size }, (_, index) =>
    height(instance, size, index % size, Math.floor(index / size)),
  );
}

function isStable(instance: ModelInstance, size: number): boolean {
  return heights(instance, size).every((grains) => grains < TOPPLING_THRESHOLD);
}

/** Relaxes a pile one randomly chosen unstable cell at a time, the grains passing the edge being lost. */
function relaxSequentially(
  start: readonly number[],
  size: number,
  seed: number,
): { heights: number[]; topplings: number[] } {
  const rng = createRng(seed);
  const grains = [...start];
  const topplings = start.map(() => 0);
  for (let guard = 0; guard < RELAX_CAP; guard++) {
    const unstable = grains.flatMap((count, index) => (count >= TOPPLING_THRESHOLD ? [index] : []));
    if (unstable.length === 0) {
      break;
    }
    const chosen = unstable[rng.nextInt(unstable.length)] ?? 0;
    const x = chosen % size;
    const y = Math.floor(chosen / size);
    grains[chosen] = (grains[chosen] ?? 0) - TOPPLING_THRESHOLD;
    topplings[chosen] = (topplings[chosen] ?? 0) + 1;
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx >= 0 && nx < size && ny >= 0 && ny < size) {
        const index = nx + ny * size;
        grains[index] = (grains[index] ?? 0) + 1;
      }
    }
  }

  return { heights: grains, topplings };
}

/** Places a random unstable start on the model and ticks it until the pile is stable. */
function relaxInModel(
  start: readonly number[],
  size: number,
  worldSeed: number,
): { heights: number[]; topplings: number[] } {
  const instance = build(size, worldSeed);
  for (const [index, count] of start.entries()) {
    instance.world.write(
      "cell",
      pileCell(size, index % size, Math.floor(index / size)),
      "grains",
      count,
    );
  }
  for (let guard = 0; guard < RELAX_CAP && !isStable(instance, size); guard++) {
    instance.world.step();
  }

  return {
    heights: heights(instance, size),
    topplings: Array.from({ length: size * size }, (_, index) =>
      instance.world.read(
        "cell",
        pileCell(size, index % size, Math.floor(index / size)),
        "topplings",
      ),
    ),
  };
}

describe("sandpile", () => {
  it("gives one grain to each neighbour when a cell holds four", () => {
    const instance = build(SMALL_SIDE, 1);
    instance.world.write(
      "cell",
      pileCell(SMALL_SIDE, CENTRE, CENTRE),
      "grains",
      TOPPLING_THRESHOLD,
    );
    instance.world.step();
    expect(height(instance, SMALL_SIDE, CENTRE, CENTRE)).toBe(0);
    expect(
      [
        [CENTRE + 1, CENTRE],
        [CENTRE - 1, CENTRE],
        [CENTRE, CENTRE + 1],
        [CENTRE, CENTRE - 1],
      ].map(([x = 0, y = 0]) => height(instance, SMALL_SIDE, x, y)),
    ).toEqual([1, 1, 1, 1]);
    expect(instance.metrics()).toMatchObject({ avalanche: 1, lost: 0, topplings: 1 });
  });

  it("loses the grains that cross the edge to the sink", () => {
    const instance = build(SMALL_SIDE, 1);
    instance.world.write("cell", pileCell(SMALL_SIDE, 0, 0), "grains", TOPPLING_THRESHOLD);
    instance.world.step();
    expect(instance.metrics()).toMatchObject({ avalanche: 1, grains: SINK_NEIGHBOURS });
    expect(
      instance.world.read("cell", pileCell(SMALL_SIDE, -1, 0), "grains") +
        instance.world.read("cell", pileCell(SMALL_SIDE, 0, -1), "grains"),
    ).toBe(SINK_NEIGHBOURS);
  });

  it("accounts for every grain exactly: the world total never changes and the pile plus the sink equals what left the reservoir", () => {
    const failures: number[] = [];
    for (const seed of SEEDS) {
      const instance = build(CRITICAL_SIDE, seed);
      instance.world.run(CRITICAL_TICKS);
      const metrics = instance.metrics();
      const added = RESERVOIR_GRAINS - instance.world.read("cell", RESERVOIR_CELL, "grains");
      if (
        instance.world.total("cell", "grains") !== RESERVOIR_GRAINS ||
        metricOf(metrics, "grains") + metricOf(metrics, "lost") !== added ||
        added < 1
      ) {
        failures.push(seed);
      }
    }
    expect(failures).toEqual([]);
  });

  it("adds a grain per tick to a stable pile only", () => {
    const instance = build(SMALL_SIDE, 1, "centre");
    instance.world.step();
    expect(height(instance, SMALL_SIDE, CENTRE, CENTRE)).toBe(1);
    instance.world.write("cell", pileCell(SMALL_SIDE, 0, 0), "grains", TOPPLING_THRESHOLD);
    const before = RESERVOIR_GRAINS - instance.world.read("cell", RESERVOIR_CELL, "grains");
    instance.world.step();
    expect(RESERVOIR_GRAINS - instance.world.read("cell", RESERVOIR_CELL, "grains")).toBe(before);
  });

  it("settles into the same stable pile and the same topplings whatever the order of toppling (the abelian property)", () => {
    const mismatches: number[] = [];
    for (const seed of SEEDS) {
      const placing = createRng(seed);
      const start = Array.from({ length: SIDE * SIDE }, () => placing.nextInt(MAX_PLACED + 1));
      const model = relaxInModel(start, SIDE, seed);
      const orders = [seed, seed + SEEDS.length].map((order) =>
        relaxSequentially(start, SIDE, order),
      );
      const agree =
        orders.every(
          (reference) =>
            reference.heights.join() === model.heights.join() &&
            reference.topplings.join() === model.topplings.join(),
        ) && model.heights.every((count) => count <= MAX_STABLE_HEIGHT);
      if (!agree) {
        mismatches.push(seed);
      }
    }
    expect(mismatches).toEqual([]);
  });

  it("builds a self-organised pile with avalanches of many sizes", () => {
    const failures: number[] = [];
    for (const seed of SEEDS) {
      const instance = build(CRITICAL_SIDE, seed);
      let largest = 0;
      for (let tick = 0; tick < CRITICAL_TICKS; tick++) {
        instance.world.step();
        largest = Math.max(largest, metricOf(instance.metrics(), "avalanche"));
      }
      const mean = metricOf(instance.metrics(), "grains") / (CRITICAL_SIDE * CRITICAL_SIDE);
      if (largest <= 1 || mean < MIN_MEAN_HEIGHT) {
        failures.push(seed);
      }
    }
    expect(failures).toEqual([]);
  });

  it("keeps a pile fed at the centre symmetric under every reflection", () => {
    const failures: number[] = [];
    for (const seed of SEEDS) {
      const instance = build(SIDE, seed, "centre");
      instance.world.run(MIRROR_TICKS);
      const last = SIDE - 1;
      const asymmetric = heights(instance, SIDE).some((grains, index) => {
        const x = index % SIDE;
        const y = Math.floor(index / SIDE);

        return (
          grains !== height(instance, SIDE, last - x, y) ||
          grains !== height(instance, SIDE, x, last - y) ||
          grains !== height(instance, SIDE, y, x)
        );
      });
      if (asymmetric) {
        failures.push(seed);
      }
    }
    expect(failures).toEqual([]);
  });

  it("repeats a run exactly from the same seed and differs between seeds", () => {
    const first = evaluateModel(sandpile, {}, SEEDS[0] ?? 0, RUN_TICKS);
    expect(evaluateModel(sandpile, {}, SEEDS[0] ?? 0, RUN_TICKS)).toEqual(first);
    expect(evaluateModel(sandpile, {}, SEEDS[1] ?? 0, RUN_TICKS)).not.toEqual(first);
  });

  it("resumes from a snapshot to exactly the bytes of an uninterrupted run", () => {
    const failures: number[] = [];
    for (const seed of SEEDS) {
      const values = resolveValues(sandpile, { size: CRITICAL_SIDE });
      const { resumed, straight } = runWithResume({
        model: sandpile,
        pause: PAUSE,
        seed,
        spec: sandpileSpec(values, seed),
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
