import type { ObjectiveSpec } from "../../src/search/objective.ts";
import type { ParameterSpace, ParameterValue } from "../../src/search/parameter.ts";

/** A search problem: where to look, what to minimise and the model that scores a point. */
export interface Benchmark {
  readonly space: ParameterSpace;
  readonly objectives: readonly ObjectiveSpec[];
  readonly evaluate: (
    values: Readonly<Record<string, ParameterValue>>,
    seed: number,
  ) => Record<string, number>;
}

/**
 * A parameter space of unit reals named p0, p1 and so on.
 * @param dimensions - How many parameters.
 * @returns The space.
 */
export function unitSpace(dimensions: number): ParameterSpace {
  return Object.fromEntries(
    Array.from({ length: dimensions }, (_, i) => [
      `p${String(i)}`,
      { kind: "real", min: 0, max: 1 },
    ]),
  );
}

function boxSpace(dimensions: number, min: number, max: number): ParameterSpace {
  return Object.fromEntries(
    Array.from({ length: dimensions }, (_, i) => [`x${String(i)}`, { kind: "real", min, max }]),
  );
}

function coordinates(values: Readonly<Record<string, ParameterValue>>): number[] {
  return Object.values(values).map((value) => {
    if (typeof value !== "number") {
      throw new TypeError("benchmarks take numeric parameters");
    }

    return value;
  });
}

/** Half-width of the sphere search box, the usual [-5, 5]. */
const SPHERE_BOUND = 5;
/** Half-width of the Rosenbrock search box. */
const ROSENBROCK_BOUND = 2.048;
/** Half-width of the Rastrigin search box. */
const RASTRIGIN_BOUND = 5.12;
/** The Rosenbrock valley's steepness coefficient. */
const ROSENBROCK_STEEPNESS = 100;
/** The Rastrigin amplitude A. */
const RASTRIGIN_AMPLITUDE = 10;
/** The ZDT1 coefficient 9 in g = 1 + 9 * sum(x_2..x_d) / (d - 1). */
const ZDT1_SLOPE = 9;

const SINGLE: readonly ObjectiveSpec[] = [{ name: "value", direction: "minimise" }];

/**
 * The sphere function, the sum of squares; minimum 0 at the origin.
 * @param dimensions - How many parameters.
 * @returns The benchmark on [-5, 5]^d.
 */
export function sphere(dimensions: number): Benchmark {
  return {
    space: boxSpace(dimensions, -SPHERE_BOUND, SPHERE_BOUND),
    objectives: SINGLE,
    evaluate: (values) => ({ value: coordinates(values).reduce((sum, x) => sum + x * x, 0) }),
  };
}

/**
 * The Rosenbrock valley; minimum 0 at (1, ..., 1).
 * @param dimensions - How many parameters, at least two.
 * @returns The benchmark on [-2.048, 2.048]^d.
 */
export function rosenbrock(dimensions: number): Benchmark {
  return {
    space: boxSpace(dimensions, -ROSENBROCK_BOUND, ROSENBROCK_BOUND),
    objectives: SINGLE,
    evaluate(values) {
      const x = coordinates(values);
      let sum = 0;
      for (let i = 0; i + 1 < x.length; i++) {
        const a = x[i] ?? 0;
        const b = x[i + 1] ?? 0;
        sum += ROSENBROCK_STEEPNESS * (b - a * a) * (b - a * a) + (1 - a) * (1 - a);
      }

      return { value: sum };
    },
  };
}

/**
 * The Rastrigin function, a sphere with a lattice of local minima; minimum 0 at the origin.
 * @param dimensions - How many parameters.
 * @returns The benchmark on [-5.12, 5.12]^d.
 */
export function rastrigin(dimensions: number): Benchmark {
  return {
    space: boxSpace(dimensions, -RASTRIGIN_BOUND, RASTRIGIN_BOUND),
    objectives: SINGLE,
    evaluate: (values) => ({
      value:
        RASTRIGIN_AMPLITUDE * dimensions +
        coordinates(values).reduce(
          (sum, x) => sum + x * x - RASTRIGIN_AMPLITUDE * Math.cos(2 * Math.PI * x),
          0,
        ),
    }),
  };
}

/**
 * ZDT1, two objectives with a convex front f2 = 1 - sqrt(f1) reached when every parameter after the first is zero.
 * @param dimensions - How many parameters, at least two.
 * @returns The benchmark on [0, 1]^d.
 */
export function zdt1(dimensions: number): Benchmark {
  return {
    space: boxSpace(dimensions, 0, 1),
    objectives: [
      { name: "f1", direction: "minimise" },
      { name: "f2", direction: "minimise" },
    ],
    evaluate(values) {
      const x = coordinates(values);
      const first = x[0] ?? 0;
      const g = 1 + (ZDT1_SLOPE * x.slice(1).reduce((sum, v) => sum + v, 0)) / (dimensions - 1);

      return { f1: first, f2: g * (1 - Math.sqrt(first / g)) };
    },
  };
}

/** The ratio between the largest and the smallest weight of the ellipsoid. */
const ELLIPSOID_CONDITION = 1e6;
/** Where the ellipsoid's minimum lies in every coordinate, off the centre of its box. */
const ELLIPSOID_OPTIMUM = 1;

/**
 * An axis-parallel ellipsoid with geometrically spaced weights, ill conditioned so that learning the covariance matters; minimum 0 at (1, ..., 1).
 * @param dimensions - How many parameters, at least two.
 * @returns The benchmark on [-5, 5]^d.
 */
export function ellipsoid(dimensions: number): Benchmark {
  return {
    space: boxSpace(dimensions, -SPHERE_BOUND, SPHERE_BOUND),
    objectives: SINGLE,
    evaluate: (values) => ({
      value: coordinates(values).reduce(
        (sum, x, i) =>
          sum +
          Math.pow(ELLIPSOID_CONDITION, i / (dimensions - 1)) *
            (x - ELLIPSOID_OPTIMUM) *
            (x - ELLIPSOID_OPTIMUM),
        0,
      ),
    }),
  };
}
