import path from "node:path";
import { describe, expect, it } from "vitest";
import { isRecord } from "../src/search/internal.ts";
import * as original from "../src/search/sensitivity/sobol-indices.ts";
import { loadMutant } from "./support/mutate.ts";
import type { Mutation } from "./support/mutate.ts";

/** Literals of the hand-checked cases, named by their value. */
const NUM_0_1 = 0.1;
const NUM_0_2 = 0.2;
const NUM_0_25 = 0.25;
const NUM_0_5 = 0.5;
const NUM_0_8 = 0.8;
const NUM_12 = 12;
const NUM_18 = 18;
const NUM_1_25 = 1.25;
const NUM_1_75 = 1.75;
const NUM_225 = 225;
const NUM_3 = 3;
const NUM_4 = 4;
const NUM_4_5 = 4.5;
const NUM_5 = 5;
const NUM_8 = 8;
const NUM_9 = 9;

type Module = typeof original;

/**
 * How the sample sizes and tolerances were chosen. Ishigami (a = 7, b = 0.1) and the g-function with a = (0, 1, 4.5, 9) were run on search seeds 1 to 10 (a scratch script, not committed) and the worst absolute error over every first-order and total index was doubled and rounded up to give each tolerance. Ishigami: 8.9e-2 with 256 rows, 2.4e-2 with 1024 and 3.6e-3 with 4096 (tolerance 0.01 at 4096, which costs 20480 model runs); the g-function: 7.3e-3 with 1024 rows and 1.5e-3 with 4096 (tolerance 0.004 at 4096). The 95% bootstrap intervals held the analytic value for all 60 estimates at each of the three Ishigami sizes, whose mean widths were 0.26, 0.12 and 0.063.
 */
const ROWS = 4096;
const FEW_ROWS = 256;
const SEED = 1;
const ISHIGAMI_TOLERANCE = 0.01;
const G_TOLERANCE = 0.004;
/** The Ishigami constants of the usual test case. */
const ISHIGAMI_A = 7;
const ISHIGAMI_B = 0.1;
/** The g-function's coefficients; a small one marks an important parameter. */
const G_COEFFICIENTS = [0, 1, NUM_4_5, NUM_9];

const PI4 = Math.PI ** NUM_4;
const PI8 = Math.PI ** NUM_8;
const ISHIGAMI_VARIANCE =
  (ISHIGAMI_A * ISHIGAMI_A) / NUM_8 +
  (ISHIGAMI_B * PI4) / NUM_5 +
  (ISHIGAMI_B * ISHIGAMI_B * PI8) / NUM_18 +
  1 / 2;
const ISHIGAMI_FIRST = [
  (1 + (ISHIGAMI_B * PI4) / NUM_5) ** 2 / 2 / ISHIGAMI_VARIANCE,
  ISHIGAMI_A ** 2 / NUM_8 / ISHIGAMI_VARIANCE,
  0,
];
const ISHIGAMI_INTERACTION = (NUM_8 * ISHIGAMI_B * ISHIGAMI_B * PI8) / NUM_225 / ISHIGAMI_VARIANCE;
const ISHIGAMI_TOTAL = [
  (ISHIGAMI_FIRST[0] ?? 0) + ISHIGAMI_INTERACTION,
  ISHIGAMI_FIRST[1] ?? 0,
  ISHIGAMI_INTERACTION,
];

function ishigami(point: readonly number[]): number {
  const [x1, x2, x3] = point.map((u) => -Math.PI + 2 * Math.PI * u);

  return (
    Math.sin(x1 ?? 0) +
    ISHIGAMI_A * Math.sin(x2 ?? 0) ** 2 +
    ISHIGAMI_B * (x3 ?? 0) ** NUM_4 * Math.sin(x1 ?? 0)
  );
}

const G_PARTIAL = G_COEFFICIENTS.map((a) => 1 / NUM_3 / (1 + a) ** 2);
const G_VARIANCE = G_PARTIAL.reduce((product, v) => product * (1 + v), 1) - 1;
const G_FIRST = G_PARTIAL.map((v) => v / G_VARIANCE);
const G_TOTAL = G_PARTIAL.map(
  (v, i) =>
    (v * G_PARTIAL.reduce((product, w, j) => (j === i ? product : product * (1 + w)), 1)) /
    G_VARIANCE,
);

function gFunction(point: readonly number[]): number {
  return point.reduce(
    (product, u, i) =>
      (product * (Math.abs(NUM_4 * u - 2) + (G_COEFFICIENTS[i] ?? 0))) /
      (1 + (G_COEFFICIENTS[i] ?? 0)),
    1,
  );
}

/** Every behaviour of the Sobol indices module that a test pins down, as a list of failed expectations (empty when the module is right). */
function failures(module: Readonly<Module>): string[] {
  const found: string[] = [];
  const check = (name: string, ok: boolean): void => {
    if (!ok) {
      found.push(name);
    }
  };
  const worstError = (
    result: ReturnType<Module["sobol"]>,
    first: readonly number[],
    total: readonly number[],
  ): number =>
    Math.max(
      ...result.firstOrder.map((e, i) => Math.abs(e.value - (first[i] ?? 0))),
      ...result.total.map((e, i) => Math.abs(e.value - (total[i] ?? 0))),
    );
  const contains = (
    result: ReturnType<Module["sobol"]>,
    first: readonly number[],
    total: readonly number[],
  ): boolean =>
    result.firstOrder.every(
      (e, i) => (first[i] ?? 0) >= e.interval[0] && (first[i] ?? 0) <= e.interval[1],
    ) &&
    result.total.every(
      (e, i) => (total[i] ?? 0) >= e.interval[0] && (total[i] ?? 0) <= e.interval[1],
    );

  const ish = module.sobol({ dimension: 3, samples: ROWS, seed: SEED }, ishigami);
  check(
    "Ishigami indices match the analytic values",
    worstError(ish, ISHIGAMI_FIRST, ISHIGAMI_TOTAL) < ISHIGAMI_TOLERANCE,
  );
  check(
    "Ishigami intervals contain the analytic values",
    contains(ish, ISHIGAMI_FIRST, ISHIGAMI_TOTAL),
  );
  check(
    "every interval brackets its estimate",
    [...ish.firstOrder, ...ish.total].every(
      (e) => e.interval[0] <= e.value && e.value <= e.interval[1],
    ),
  );
  const few = module.sobol({ dimension: 3, samples: FEW_ROWS, seed: SEED }, ishigami);
  const width = (r: ReturnType<Module["sobol"]>): number =>
    r.total.reduce((s, e) => s + e.interval[1] - e.interval[0], 0);
  check("intervals narrow as the sample grows", width(ish) > 0 && width(ish) < width(few) / 2);
  check(
    "the output variance is the Ishigami variance",
    Math.abs(ish.variance - ISHIGAMI_VARIANCE) < NUM_0_1 * ISHIGAMI_VARIANCE,
  );
  check(
    "the third Ishigami parameter has no main effect but a total effect",
    Math.abs(ish.firstOrder[2]?.value ?? 1) < ISHIGAMI_TOLERANCE &&
      (ish.total[2]?.value ?? 0) > NUM_0_2,
  );

  const g = module.sobol(
    { dimension: G_COEFFICIENTS.length, samples: ROWS, seed: SEED },
    gFunction,
  );
  check(
    "g-function indices match the analytic values",
    worstError(g, G_FIRST, G_TOTAL) < G_TOLERANCE,
  );

  const additive = module.sobol(
    { dimension: 2, samples: ROWS, seed: SEED },
    (p) => (p[0] ?? 0) + 2 * (p[1] ?? 0),
  );
  check(
    "an additive model has first-order equal to total, 1/5 and 4/5",
    worstError(additive, [NUM_0_2, NUM_0_8], [NUM_0_2, NUM_0_8]) < G_TOLERANCE,
  );
  const product = module.sobol(
    { dimension: 2, samples: ROWS, seed: SEED },
    (p) => ((p[0] ?? 0) - NUM_0_5) * ((p[1] ?? 0) - NUM_0_5),
  );
  check(
    "a pure interaction has no main effects and total effects of one",
    worstError(product, [0, 0], [1, 1]) < ISHIGAMI_TOLERANCE * NUM_5,
  );

  const options = { dimension: 3, samples: FEW_ROWS, seed: SEED };
  const design = module.sobolDesign(options);
  check(
    "the design has N rows in the unit cube",
    design.a.length === FEW_ROWS &&
      design.b.length === FEW_ROWS &&
      [...design.a, ...design.b].every(
        (row) => row.length === NUM_3 && row.every((x) => x >= 0 && x < 1),
      ),
  );
  check(
    "AB_i is A with column i taken from B",
    design.ab.every((matrix, i) =>
      matrix.every((row, j) =>
        row.every((value, k) => value === (k === i ? design.b[j]?.[k] : design.a[j]?.[k])),
      ),
    ),
  );
  check(
    "A and B are different samples",
    design.a.every((row, j) => row.every((value, k) => value !== design.b[j]?.[k])),
  );
  check(
    "the design is repeatable and depends on the seed",
    JSON.stringify(module.sobolDesign(options)) === JSON.stringify(design) &&
      JSON.stringify(module.sobolDesign({ ...options, seed: SEED + 1 })) !== JSON.stringify(design),
  );
  let calls = 0;
  module.sobol(options, (point) => {
    calls += 1;

    return ishigami(point);
  });
  check("an analysis costs N times dimension + 2 evaluations", calls === FEW_ROWS * NUM_5);
  check(
    "the intervals are repeatable",
    JSON.stringify(module.sobol(options, ishigami)) ===
      JSON.stringify(module.sobol(options, ishigami)),
  );

  return found;
}

describe("Sobol indices by the Saltelli estimator", () => {
  it("meets every pinned behaviour", () => {
    expect(failures(original)).toEqual([]);
  });

  it("rejects bad options, mismatched outputs and a constant model", () => {
    const options = { dimension: 2, samples: 8, seed: 1 };
    expect(() => original.sobolDesign({ ...options, dimension: 0 })).toThrow(RangeError);
    expect(() => original.sobolDesign({ ...options, dimension: 9 })).toThrow(RangeError);
    expect(() => original.sobolDesign({ ...options, samples: 1 })).toThrow(RangeError);
    expect(() => original.sobolDesign({ ...options, resamples: 1 })).toThrow(RangeError);
    expect(() => original.sobol(options, () => 1)).toThrow(RangeError);
    expect(() => original.sobolIndices(options, { a: [], b: [], ab: [] })).toThrow(RangeError);
  });

  it("is exact for a model whose indices are known in closed form on a tiny design", () => {
    const options = { dimension: 1, samples: 2, seed: 1, resamples: 2 };
    const outputs = { a: [0, 1], b: [1, NUM_3], ab: [[1, NUM_3]] };
    const result = original.sobolIndices(options, outputs);
    const centre = NUM_5 / NUM_4;
    const variance = (NUM_1_25 ** 2 + NUM_0_25 ** 2 + NUM_0_25 ** 2 + NUM_1_75 ** 2) / NUM_4;
    expect(centre).toBe(NUM_1_25);
    expect(result.variance).toBeCloseTo(variance, NUM_12);
    expect(result.firstOrder[0]?.value).toBeCloseTo(
      (1 * (1 - 0) + NUM_3 * (NUM_3 - 1)) / 2 / variance,
      NUM_12,
    );
    expect(result.total[0]?.value).toBeCloseTo(
      ((0 - 1) ** 2 + (1 - NUM_3) ** 2) / 2 / (2 * variance),
      NUM_12,
    );
  });
});

const SOURCE = path.resolve(import.meta.dirname, "../src/search/sensitivity/sobol-indices.ts");

function isModule(loaded: unknown): loaded is Module {
  return isRecord(loaded) && typeof loaded.sobol === "function";
}

const mutations: readonly Mutation[] = [
  {
    name: "the first-order estimator weighs by A instead of B",
    from: "at(fb, k) * (at(column, row) - at(fa, k))",
    to: "at(fa, k) * (at(column, row) - at(fa, k))",
  },
  { name: "the total effect omits the factor of one half", from: "(2 * variance)", to: "variance" },
  {
    name: "the variance is not centred",
    from: "const centre = mean([...fa, ...fb]);",
    to: "const centre = 0;",
  },
  {
    name: "AB_i takes the column from A instead of B",
    from: "k === i ? at(at(b, j), k) : value",
    to: "k === i ? at(at(a, j), k) : value",
  },
  {
    name: "B repeats A",
    from: "row.slice(options.dimension))",
    to: "row.slice(0, options.dimension))",
  },
  {
    name: "the bootstrap does not resample",
    from: "all.map(() => rng.nextInt(options.samples))",
    to: "all.map((row) => row)",
  },
  {
    name: "the interval runs from the upper to the lower quantile",
    from: "const LOWER_QUANTILE = 0.025;",
    to: "const LOWER_QUANTILE = 0.975;",
  },
];

describe("mutation checks: breaking a behaviour of the Sobol indices fails a pinned expectation", () => {
  it.each(mutations)("$name", async (mutation) => {
    const mutant = await loadMutant(SOURCE, mutation, isModule);
    expect(failures(mutant).length).toBeGreaterThan(0);
  });
});
