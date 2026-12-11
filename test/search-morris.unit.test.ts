import path from "node:path";
import { describe, expect, it } from "vitest";
import { isRecord } from "../src/search/internal.ts";
import * as original from "../src/search/sensitivity/morris.ts";
import { loadMutant } from "./support/mutate.ts";
import type { Mutation } from "./support/mutate.ts";

/** Literals of the hand-checked cases, named by their value. */
const NUM_0_1 = 0.1;
const NUM_0_2 = 0.2;
const NUM_0_5 = 0.5;
const NUM_3 = 3;
const NUM_4 = 4;
const NUM_NEG_2 = -2;

type Module = typeof original;

const LEVELS = 4;
const TRAJECTORIES = 8;
const SEED = 3;
/** The coefficients of the linear model, with a negative one and a parameter that does nothing. */
const COEFFICIENTS = [NUM_3, NUM_NEG_2, NUM_0_5, 0];
/** Trajectories for the one-parameter quadratic, enough that the mean of its two possible effects settles. */
const QUADRATIC_TRAJECTORIES = 64;
/** The tolerance for the quadratic's mean effect: its two effects, 2/3 and 4/3, have a standard deviation of 1/3, so 64 trajectories give a standard error near 0.04. */
const QUADRATIC_TOLERANCE = 0.2;
const EXACT = 1e-12;

function linear(point: readonly number[]): number {
  return point.reduce((sum, x, i) => sum + (COEFFICIENTS[i] ?? 0) * x, 0);
}

/** Every behaviour of the Morris module that a test pins down, as a list of failed expectations (empty when the module is right). */
function failures(module: Readonly<Module>): string[] {
  const found: string[] = [];
  const check = (name: string, ok: boolean): void => {
    if (!ok) {
      found.push(name);
    }
  };
  const options = {
    dimension: COEFFICIENTS.length,
    levels: LEVELS,
    trajectories: TRAJECTORIES,
    seed: SEED,
  };
  const delta = LEVELS / (2 * (LEVELS - 1));

  const design = module.morrisDesign(options);
  check(
    "every trajectory visits dimension + 1 points",
    design.points.every((t) => t.length === COEFFICIENTS.length + 1),
  );
  check(
    "each step changes exactly the named coordinate by delta",
    design.points.every((trajectory, t) =>
      (design.changed[t] ?? []).every((coordinate, k) => {
        const before = trajectory[k] ?? [];
        const after = trajectory[k + 1] ?? [];

        return before.every((value, i) =>
          i === coordinate
            ? Math.abs(Math.abs((after[i] ?? 0) - value) - delta) < EXACT
            : after[i] === value,
        );
      }),
    ),
  );
  check(
    "every coordinate changes once per trajectory",
    design.changed.every(
      (order) => [...order].sort((x, y) => x - y).join() === COEFFICIENTS.map((_, i) => i).join(),
    ),
  );
  check(
    "points stay on the grid inside the unit cube",
    design.points.every((t) =>
      t.every((point) =>
        point.every(
          (x) =>
            x >= 0 && x <= 1 && Math.abs(x * (LEVELS - 1) - Math.round(x * (LEVELS - 1))) < EXACT,
        ),
      ),
    ),
  );
  check(
    "the design is repeatable and depends on the seed",
    JSON.stringify(module.morrisDesign(options)) === JSON.stringify(design) &&
      JSON.stringify(module.morrisDesign({ ...options, seed: SEED + 1 })) !==
        JSON.stringify(design),
  );
  check(
    "the order of changes varies between trajectories",
    new Set(design.changed.map((order) => order.join())).size > 1,
  );
  check(
    "base points are spread over the levels",
    new Set(design.points.map((t) => JSON.stringify(t[0]))).size > 1,
  );

  const results = module.morris(options, linear);
  check(
    "mu is the coefficient of a linear model",
    results.every((r, i) => Math.abs(r.mu - (COEFFICIENTS[i] ?? 0)) < EXACT),
  );
  check(
    "mu-star is the magnitude of the coefficient",
    results.every((r, i) => Math.abs(r.muStar - Math.abs(COEFFICIENTS[i] ?? 0)) < EXACT),
  );
  check(
    "a linear model has no spread",
    results.every((r) => r.sigma < EXACT),
  );
  check(
    "effects are reported per trajectory",
    results.every((r) => r.effects.length === TRAJECTORIES),
  );

  let calls = 0;
  module.morris(options, (point) => {
    calls += 1;

    return linear(point);
  });
  check(
    "a screening costs trajectories times dimension + 1 evaluations",
    calls === TRAJECTORIES * (COEFFICIENTS.length + 1),
  );

  const square = module.morris(
    { dimension: 1, levels: LEVELS, trajectories: QUADRATIC_TRAJECTORIES, seed: SEED },
    (p) => (p[0] ?? 0) * (p[0] ?? 0),
  )[0];
  const third = 1 / NUM_3;
  check(
    "the quadratic's effects are 2/3 or 4/3, which are the only effects it has on four levels",
    (square?.effects ?? []).every(
      (e) => Math.abs(e - 2 * third) < EXACT || Math.abs(e - NUM_4 * third) < EXACT,
    ),
  );
  check(
    "the quadratic's mean effect is near 1",
    Math.abs((square?.mu ?? 0) - 1) < QUADRATIC_TOLERANCE,
  );
  check(
    "the quadratic's spread is near a third",
    Math.abs((square?.sigma ?? 0) - third) < QUADRATIC_TOLERANCE / 2,
  );
  const centre = (square?.effects ?? []).reduce((s, e) => s + e, 0) / QUADRATIC_TRAJECTORIES;
  const variance =
    (square?.effects ?? []).reduce((s, e) => s + (e - centre) * (e - centre), 0) /
    (QUADRATIC_TRAJECTORIES - 1);
  check(
    "sigma is the sample standard deviation of the effects",
    Math.abs((square?.sigma ?? 0) - Math.sqrt(variance)) < EXACT,
  );

  const product = module.morris(options, (p) => (p[0] ?? 0) * (p[1] ?? 0));
  check(
    "interacting parameters have a spread",
    (product[0]?.sigma ?? 0) > NUM_0_1 && (product[1]?.sigma ?? 0) > NUM_0_1,
  );
  check("a parameter outside the interaction has none", (product[2]?.muStar ?? 1) < EXACT);
  const swing = module.morris(
    { ...options, trajectories: 32 },
    (p) => ((p[0] ?? 0) - NUM_0_5) * ((p[0] ?? 0) - NUM_0_5),
  );
  check(
    "mu-star bounds the magnitude of mu",
    swing.every((r) => r.muStar >= Math.abs(r.mu) - EXACT),
  );
  check(
    "a sign-changing effect (every effect of a parabola about the middle has magnitude 1/3) leaves mu near zero and mu-star at 1/3",
    Math.abs((swing[0]?.muStar ?? 0) - 1 / NUM_3) < EXACT && Math.abs(swing[0]?.mu ?? 1) < NUM_0_2,
  );

  return found;
}

describe("Morris elementary effects", () => {
  it("meets every pinned behaviour", () => {
    expect(failures(original)).toEqual([]);
  });

  it("rejects odd levels, too few trajectories and a bad dimension, and mismatched outputs", () => {
    const base = { dimension: 2, levels: 4, trajectories: 3, seed: 1 };
    expect(() => original.morrisDesign({ ...base, levels: 3 })).toThrow(RangeError);
    expect(() => original.morrisDesign({ ...base, levels: 0 })).toThrow(RangeError);
    expect(() => original.morrisDesign({ ...base, trajectories: 1 })).toThrow(RangeError);
    expect(() => original.morrisDesign({ ...base, dimension: 0 })).toThrow(RangeError);
    expect(() => original.morrisIndices(original.morrisDesign(base), [[0, 0, 0]])).toThrow(
      RangeError,
    );
  });
});

const SOURCE = path.resolve(import.meta.dirname, "../src/search/sensitivity/morris.ts");

function isModule(loaded: unknown): loaded is Module {
  return isRecord(loaded) && typeof loaded.morris === "function";
}

const mutations: readonly Mutation[] = [
  {
    name: "an effect is divided by the size of the step, not its signed value",
    from: "/ move)",
    to: "/ Math.abs(move))",
  },
  {
    name: "mu-star does not take absolute values",
    from: "mean(own.map((value) => Math.abs(value)))",
    to: "mean(own)",
  },
  {
    name: "sigma divides by n, not n - 1",
    from: "squares / (own.length - 1)",
    to: "squares / own.length",
  },
  {
    name: "every trajectory starts at the lowest level",
    from: "rng.nextInt(options.levels))",
    to: "0)",
  },
  {
    name: "an effect is credited to the next parameter",
    from: "at(effects, coordinate).push(",
    to: "at(effects, (coordinate + 1) % effects.length).push(",
  },
  {
    name: "the step is one grid level, not half the levels",
    from: "const step = options.levels / 2;",
    to: "const step = 1;",
  },
  {
    name: "the parameters are always changed in the same order",
    from: "const j = rng.nextInt(i + 1);",
    to: "const j = i;",
  },
];

describe("mutation checks: breaking a behaviour of Morris screening fails a pinned expectation", () => {
  it.each(mutations)("$name", async (mutation) => {
    const mutant = await loadMutant(SOURCE, mutation, isModule);
    expect(failures(mutant).length).toBeGreaterThan(0);
  });
});
