import { describe, expect, it } from "vitest";
import type { ParameterSpace } from "../src/search/parameter.ts";
import { createGridSearcher } from "../src/search/searchers/grid.ts";
import { createLatinHypercubeSearcher } from "../src/search/searchers/latin-hypercube.ts";
import { createRandomSearcher } from "../src/search/searchers/random.ts";
import gridCases from "./fixtures/search-grid-cases.json" with { type: "json" };
import { unitSpace } from "./support/benchmarks.ts";

const SEED = 11;
const SAMPLES = 64;
const DIMENSIONS = 5;
/** A request larger than any design or grid in these cases holds, so it drains what is left. */
const DRAIN_ASK = 100;
/** A request for more candidates than the Latin hypercube design has left. */
const OVERSIZED_ASK = 5;
/** Levels per parameter of the grid that visits every point. */
const GRID_LEVELS = 3;
/** Number of leading grid points compared against the fixture. */
const GRID_PREFIX_LENGTH = 5;
/** A level count larger than the integers `c` has, which caps at them. */
const EXCESS_LEVELS = 9;
/** The middle of the unit interval, where a single level sits. */
const MIDDLE = 0.5;
/** Grid levels that span the unit interval at quarter steps. */
const FIVE_LEVELS = 5;
/** Candidates drawn to judge the spread of the random searcher. */
const RANDOM_DRAWS = 4000;
/** The tolerance on the sample mean of uniform draws, over six standard errors of it at `RANDOM_DRAWS`. */
const MEAN_TOLERANCE = 0.03;
/** Candidates drawn before checking that ids continue across calls. */
const FIRST_BATCH = 3;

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
    expect(searcher.ask(OVERSIZED_ASK).length).toBe(1);
    expect(searcher.ask(OVERSIZED_ASK)).toEqual([]);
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
    const grid = createGridSearcher({ space, objectiveCount: 1, seed: SEED, levels: GRID_LEVELS });
    const points = grid.ask(DRAIN_ASK).map((candidate) => Object.values(candidate.values));
    expect(points.length).toBe(GRID_LEVELS * 2 * 2);
    expect(points.slice(0, GRID_PREFIX_LENGTH)).toEqual(gridCases.gridPrefix);
    expect(new Set(points.map((point) => point.join("|"))).size).toBe(points.length);
    expect(grid.ask(1)).toEqual([]);
  });

  it("caps integer levels at the integers available and takes levels by name", () => {
    const grid = createGridSearcher({
      space,
      objectiveCount: 1,
      seed: SEED,
      levels: { a: 2, c: EXCESS_LEVELS },
    });
    expect(grid.ask(DRAIN_ASK).length).toBe(2 * 2 * 2);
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
        one.ask(DRAIN_ASK).map((c) => c.values),
        "p0",
      ),
    ).toEqual([MIDDLE]);
    const five = createGridSearcher({
      space: unitSpace(1),
      objectiveCount: 1,
      seed: SEED,
      levels: FIVE_LEVELS,
    });
    expect(
      column(
        five.ask(DRAIN_ASK).map((c) => c.values),
        "p0",
      ),
    ).toEqual(gridCases.fiveLevels);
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
      .ask(RANDOM_DRAWS)
      .map((c) => c.values);
    const first = column(points, "p0");
    expect(first.every((u) => u >= 0 && u < 1)).toBe(true);
    const mean = first.reduce((sum, u) => sum + u, 0) / first.length;
    expect(Math.abs(mean - MIDDLE)).toBeLessThan(MEAN_TOLERANCE);
  });

  it("differs between seeds and numbers candidates consecutively across calls", () => {
    const a = createRandomSearcher({ space: unitSpace(2), objectiveCount: 1, seed: 1 });
    const b = createRandomSearcher({ space: unitSpace(2), objectiveCount: 1, seed: 2 });
    expect(a.ask(FIRST_BATCH)).not.toEqual(b.ask(FIRST_BATCH));
    expect(a.ask(2).map((c) => c.id)).toEqual([FIRST_BATCH, FIRST_BATCH + 1]);
  });
});
