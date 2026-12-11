import { describe, expect, it } from "vitest";
import type { ParameterSpace } from "../src/search/parameter.ts";
import { createGridSearcher } from "../src/search/searchers/grid.ts";
import { createLatinHypercubeSearcher } from "../src/search/searchers/latin-hypercube.ts";
import { createRandomSearcher } from "../src/search/searchers/random.ts";
import { unitSpace } from "./support/benchmarks.ts";

const SEED = 11;
const SAMPLES = 64;
const DIMENSIONS = 5;

function column(
  searcherValues: readonly Readonly<Record<string, string | number>>[],
  name: string,
): number[] {
  return searcherValues.map((values) => {
    const value = values[name];
    if (typeof value !== "number") {
      throw new TypeError("expected a number");
    }

    return value;
  });
}

describe("createLatinHypercubeSearcher", () => {
  const space = unitSpace(DIMENSIONS);
  const draw = (seed: number): readonly Readonly<Record<string, string | number>>[] =>
    createLatinHypercubeSearcher({ space, objectiveCount: 1, seed, samples: SAMPLES })
      .ask(SAMPLES)
      .map((candidate) => candidate.values);

  it("puts exactly one point in each stratum of every parameter", () => {
    const failures: string[] = [];
    const design = draw(SEED);
    for (const name of Object.keys(space)) {
      const strata = new Set(column(design, name).map((u) => Math.floor(u * SAMPLES)));
      if (strata.size !== SAMPLES) {
        failures.push(name);
      }
    }
    expect(design.length).toBe(SAMPLES);
    expect(failures).toEqual([]);
  });

  it("pairs strata differently for different seeds and finishes after the design", () => {
    expect(draw(SEED)).toEqual(draw(SEED));
    expect(draw(SEED)).not.toEqual(draw(SEED + 1));
    const searcher = createLatinHypercubeSearcher({
      space,
      objectiveCount: 1,
      seed: SEED,
      samples: 3,
    });
    expect(searcher.ask(2).length).toBe(2);
    expect(searcher.ask(5).length).toBe(1);
    expect(searcher.ask(5)).toEqual([]);
  });

  it("rejects a design with no samples", () => {
    expect(() =>
      createLatinHypercubeSearcher({ space, objectiveCount: 1, seed: SEED, samples: 0 }),
    ).toThrow(RangeError);
  });
});

describe("createGridSearcher", () => {
  const space: ParameterSpace = {
    a: { kind: "real", min: 0, max: 1 },
    b: { kind: "choice", choices: ["x", "y"] },
    c: { kind: "integer", min: 1, max: 2 },
  };

  it("visits every point once, the last parameter varying fastest", () => {
    const grid = createGridSearcher({ space, objectiveCount: 1, seed: SEED, levels: 3 });
    const points = grid.ask(100).map((candidate) => Object.values(candidate.values));
    expect(points.length).toBe(3 * 2 * 2);
    expect(points.slice(0, 5)).toEqual([
      [0, "x", 1],
      [0, "x", 2],
      [0, "y", 1],
      [0, "y", 2],
      [0.5, "x", 1],
    ]);
    expect(new Set(points.map((point) => point.join("|"))).size).toBe(points.length);
    expect(grid.ask(1)).toEqual([]);
  });

  it("caps integer levels at the integers available and takes levels by name", () => {
    const grid = createGridSearcher({
      space,
      objectiveCount: 1,
      seed: SEED,
      levels: { a: 2, c: 9 },
    });
    expect(grid.ask(100).length).toBe(2 * 2 * 2);
  });

  it("places a single level in the middle and spans the ends otherwise", () => {
    const one = createGridSearcher({
      space: unitSpace(1),
      objectiveCount: 1,
      seed: SEED,
      levels: 1,
    });
    expect(
      column(
        one.ask(5).map((c) => c.values),
        "p0",
      ),
    ).toEqual([0.5]);
    const five = createGridSearcher({
      space: unitSpace(1),
      objectiveCount: 1,
      seed: SEED,
      levels: 5,
    });
    expect(
      column(
        five.ask(9).map((c) => c.values),
        "p0",
      ),
    ).toEqual([0, 0.25, 0.5, 0.75, 1]);
  });

  it("rejects bad levels", () => {
    expect(() => createGridSearcher({ space, objectiveCount: 1, seed: SEED, levels: 0 })).toThrow(
      RangeError,
    );
    expect(() =>
      createGridSearcher({ space, objectiveCount: 1, seed: SEED, levels: { a: 2, z: 2 } }),
    ).toThrow(RangeError);
    expect(() =>
      createGridSearcher({ space, objectiveCount: 1, seed: SEED, levels: { a: 2 } }),
    ).toThrow(RangeError);
  });
});

describe("createRandomSearcher", () => {
  it("draws every coordinate inside its range and fills the cube evenly enough", () => {
    const space = unitSpace(2);
    const points = createRandomSearcher({ space, objectiveCount: 1, seed: SEED })
      .ask(4000)
      .map((c) => c.values);
    const first = column(points, "p0");
    expect(first.every((u) => u >= 0 && u < 1)).toBe(true);
    const mean = first.reduce((sum, u) => sum + u, 0) / first.length;
    expect(Math.abs(mean - 0.5)).toBeLessThan(0.03);
  });

  it("differs between seeds and numbers candidates consecutively across calls", () => {
    const a = createRandomSearcher({ space: unitSpace(2), objectiveCount: 1, seed: 1 });
    const b = createRandomSearcher({ space: unitSpace(2), objectiveCount: 1, seed: 2 });
    expect(a.ask(3)).not.toEqual(b.ask(3));
    expect(a.ask(2).map((c) => c.id)).toEqual([3, 4]);
  });
});
