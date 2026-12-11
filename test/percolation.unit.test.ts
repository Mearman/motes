import { describe, expect, it } from "vitest";
import {
  evaluateModel,
  instantiate,
  percolation,
  percolationSpec,
  resolveValues,
} from "../src/models/index.ts";
import type { ModelInstance } from "../src/models/index.ts";
import { metricOf, runWithResume } from "./support/model-runs.ts";

const SIDE = 8;
const COLUMN = 3;
const BROKEN_ROW = 4;
const SEED = 1;
const SEEDS = Array.from({ length: 20 }, (_, index) => index + 1);
const LARGE_SIDE = 40;
/** Well below and well above the site threshold of the square lattice, about 0.5927. */
const SPARSE = 0.45;
const DENSE = 0.75;
const SPAN_LOW_BOUND = 0.1;
const SPAN_HIGH_BOUND = 0.9;
const FRACTION_TOLERANCE = 0.05;
const ONE_ROW_CLUSTERS = 1;
const SPLIT_CLUSTERS = 2;

function empty(): ModelInstance {
  return instantiate(percolation, { occupation: 0, size: SIDE }, SEED);
}

function occupy(instance: ModelInstance, cells: readonly (readonly [number, number])[]): void {
  for (const [x, y] of cells) {
    instance.world.write("cell", x + y * SIDE, "occupied", 1);
  }
}

function column(): [number, number][] {
  return Array.from({ length: SIDE }, (_, row): [number, number] => [COLUMN, row]);
}

function spanningShare(occupation: number): number {
  const spanning = SEEDS.filter(
    (seed) => evaluateModel(percolation, { occupation, size: LARGE_SIDE }, seed, 0).spans === 1,
  );

  return spanning.length / SEEDS.length;
}

describe("percolation", () => {
  it("reports a full column as one spanning cluster", () => {
    const instance = empty();
    occupy(instance, column());
    expect(instance.metrics()).toMatchObject({
      clusters: ONE_ROW_CLUSTERS,
      largestFraction: SIDE / (SIDE * SIDE),
      spans: 1,
    });
  });

  it("splits a column with a gap into two clusters that no longer span", () => {
    const instance = empty();
    occupy(
      instance,
      column().filter(([, row]) => row !== BROKEN_ROW),
    );
    expect(instance.metrics()).toMatchObject({ clusters: SPLIT_CLUSTERS, spans: 0 });
  });

  it("joins cells only across an edge, never across a corner", () => {
    const instance = empty();
    occupy(instance, [
      [0, 0],
      [1, 1],
    ]);
    expect(instance.metrics().clusters).toBe(SPLIT_CLUSTERS);
  });

  it("does not span from one edge alone", () => {
    const instance = empty();
    occupy(instance, [
      [0, 0],
      [1, 0],
      [2, 0],
    ]);
    expect(instance.metrics()).toMatchObject({ clusters: ONE_ROW_CLUSTERS, spans: 0 });
  });

  it("spans almost never well below the threshold and almost always well above it", () => {
    expect(spanningShare(SPARSE)).toBeLessThanOrEqual(SPAN_LOW_BOUND);
    expect(spanningShare(DENSE)).toBeGreaterThanOrEqual(SPAN_HIGH_BOUND);
  });

  it("occupies about the chosen share of cells across seeds", () => {
    const shares = SEEDS.map((seed) =>
      metricOf(
        evaluateModel(percolation, { occupation: DENSE, size: LARGE_SIDE }, seed, 0),
        "occupiedFraction",
      ),
    );
    const mean = shares.reduce((sum, share) => sum + share, 0) / shares.length;
    expect(Math.abs(mean - DENSE)).toBeLessThan(FRACTION_TOLERANCE);
  });

  it("repeats a build exactly from the same seed and differs between seeds", () => {
    const first = evaluateModel(percolation, {}, SEEDS[0] ?? 0, 0);
    expect(evaluateModel(percolation, {}, SEEDS[0] ?? 0, 0)).toEqual(first);
    expect(evaluateModel(percolation, {}, SEEDS[1] ?? 0, 0)).not.toEqual(first);
  });

  it("resumes from a snapshot to exactly the bytes of an uninterrupted run", () => {
    const failures: number[] = [];
    for (const seed of SEEDS) {
      const values = resolveValues(percolation, { size: SIDE });
      const { resumed, straight } = runWithResume({
        model: percolation,
        pause: 1,
        seed,
        spec: percolationSpec(values, seed),
        ticks: SIDE,
        values,
      });
      if (Array.from(resumed).join() !== Array.from(straight).join()) {
        failures.push(seed);
      }
    }
    expect(failures).toEqual([]);
  });
});
