import { at } from "./internal.ts";

export type Direction = "minimise" | "maximise";

/**
 * An objective, read from the metric of the same name. With a `bound` it is also a constraint: a candidate whose averaged metric is on the wrong side of the bound is infeasible (at most the bound when minimising, at least the bound when maximising).
 */
export interface ObjectiveSpec {
  readonly name: string;
  readonly direction: Direction;
  readonly bound?: number;
}

/** The scale of the penalty of an infeasible candidate: every objective becomes this times one plus the total violation, so a feasible candidate whose objectives are all below it beats any infeasible one, and infeasible candidates rank by their violation. */
export const PENALTY_OFFSET = 1e30;

/**
 * Orients a metric so that smaller is better.
 * @param direction - Whether the metric is to be minimised or maximised.
 * @param value - The metric.
 * @returns `value` when minimising, `-value` when maximising.
 */
export function orient(direction: Direction, value: number): number {
  return direction === "minimise" ? value : -value;
}

/**
 * How far a metric lies beyond its bound.
 * @param spec - An objective.
 * @param value - The metric.
 * @returns Zero when the objective has no bound or the bound holds, else the distance past it.
 */
export function violation(spec: ObjectiveSpec, value: number): number {
  if (spec.bound === undefined) {
    return 0;
  }

  return Math.max(0, spec.direction === "minimise" ? value - spec.bound : spec.bound - value);
}

/**
 * Turns the averaged metrics of a candidate into oriented objective values, penalising a candidate that breaks a bound: every objective becomes {@link PENALTY_OFFSET} times one plus the total violation, so infeasible candidates rank among themselves by how far they are from feasibility.
 * @param specs - The objectives in order.
 * @param metrics - Metric values by name.
 * @returns One oriented value per objective.
 * @throws RangeError when a metric is missing or not finite.
 */
export function objectiveValues(
  specs: readonly ObjectiveSpec[],
  metrics: Readonly<Record<string, number>>,
): number[] {
  let excess = 0;
  const oriented = specs.map((spec) => {
    const value = metrics[spec.name];
    if (value === undefined || !Number.isFinite(value)) {
      throw new RangeError(`metric ${spec.name} is missing or not finite`);
    }
    excess += violation(spec, value);

    return orient(spec.direction, value);
  });

  return excess > 0 ? oriented.map(() => PENALTY_OFFSET * (1 + excess)) : oriented;
}

/**
 * Checks a list of objectives.
 * @param specs - The objectives.
 * @throws RangeError when there are none, a name repeats or a bound is not finite.
 */
export function validateObjectives(specs: readonly ObjectiveSpec[]): void {
  if (specs.length === 0) {
    throw new RangeError("a search needs at least one objective");
  }
  if (new Set(specs.map((spec) => spec.name)).size !== specs.length) {
    throw new RangeError("objective names must be distinct");
  }
  for (const index of specs.keys()) {
    const bound = at(specs, index).bound;
    if (bound !== undefined && !Number.isFinite(bound)) {
      throw new RangeError("an objective bound must be finite");
    }
  }
}
