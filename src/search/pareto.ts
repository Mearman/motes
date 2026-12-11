import { at, range } from "./internal.ts";
import type { Evaluation } from "./searcher.ts";

/**
 * Whether `a` Pareto-dominates `b` when every objective is minimised: no worse in every objective and strictly better in at least one.
 * @param a - Objective values.
 * @param b - Objective values of the same length.
 * @returns True when `a` dominates `b`.
 */
export function dominates(a: readonly number[], b: readonly number[]): boolean {
  let strictlyBetter = false;
  for (const [index, value] of a.entries()) {
    const other = at(b, index);
    if (value > other) {
      return false;
    }
    if (value < other) {
      strictlyBetter = true;
    }
  }

  return strictlyBetter;
}

/**
 * Fast non-dominated sorting (Deb et al., NSGA-II).
 * @param objectives - Objective vectors to minimise, all of the same length.
 * @returns The fronts as lists of indices into `objectives`, best front first, indices ascending within a front.
 */
export function nonDominatedSort(objectives: readonly (readonly number[])[]): number[][] {
  const dominated: number[][] = objectives.map(() => []);
  const dominatorCount: number[] = objectives.map(() => 0);
  for (const [i, a] of objectives.entries()) {
    for (const [j, b] of objectives.entries()) {
      if (i !== j && dominates(a, b)) {
        at(dominated, i).push(j);
        dominatorCount[j] = at(dominatorCount, j) + 1;
      }
    }
  }
  const fronts: number[][] = [];
  let current = range(objectives.length).filter((i) => at(dominatorCount, i) === 0);
  while (current.length > 0) {
    fronts.push(current);
    const next: number[] = [];
    for (const i of current) {
      for (const j of at(dominated, i)) {
        dominatorCount[j] = at(dominatorCount, j) - 1;
        if (at(dominatorCount, j) === 0) {
          next.push(j);
        }
      }
    }
    current = next.toSorted((x, y) => x - y);
  }

  return fronts;
}

/**
 * The crowding distance of each member of one front: for every objective, the gap between a member's neighbours when the front is ordered by that objective, normalised by the front's range and summed. The extremes of an objective get infinity.
 * @param objectives - Objective vectors, indexed as in `front`.
 * @param front - Indices of the members of one front.
 * @returns One distance per entry of `front`, in the same order.
 */
export function crowdingDistance(
  objectives: readonly (readonly number[])[],
  front: readonly number[],
): number[] {
  const distance = front.map(() => 0);
  const count = at(objectives, front[0] ?? 0).length;
  for (let m = 0; m < count; m++) {
    const order = range(front.length).toSorted(
      (x, y) => at(at(objectives, at(front, x)), m) - at(at(objectives, at(front, y)), m) || x - y,
    );
    const low = at(at(objectives, at(front, at(order, 0))), m);
    const high = at(at(objectives, at(front, at(order, order.length - 1))), m);
    distance[at(order, 0)] = Number.POSITIVE_INFINITY;
    distance[at(order, order.length - 1)] = Number.POSITIVE_INFINITY;
    if (high > low) {
      for (let k = 1; k < order.length - 1; k++) {
        const gap =
          at(at(objectives, at(front, at(order, k + 1))), m) -
          at(at(objectives, at(front, at(order, k - 1))), m);
        distance[at(order, k)] = at(distance, at(order, k)) + gap / (high - low);
      }
    }
  }

  return distance;
}

/**
 * The non-dominated evaluations.
 * @param evaluations - Evaluations with oriented objectives (smaller is better).
 * @returns The members of the first front, in input order.
 */
export function paretoFront(evaluations: readonly Evaluation[]): Evaluation[] {
  const [first] = nonDominatedSort(evaluations.map((evaluation) => evaluation.objectives));

  return (first ?? []).map((index) => at(evaluations, index));
}

/**
 * The area dominated by a set of two-objective points and bounded by a reference point, when both objectives are minimised.
 * @param points - Two-objective vectors.
 * @param reference - The reference point; points that do not dominate it add nothing.
 * @returns The dominated area.
 */
export function hypervolume2d(
  points: readonly (readonly number[])[],
  reference: readonly [number, number],
): number {
  const inside = points
    .filter((p) => at(p, 0) < reference[0] && at(p, 1) < reference[1])
    .toSorted((p, q) => at(p, 0) - at(q, 0) || at(p, 1) - at(q, 1));
  let area = 0;
  let floor = reference[1];
  for (const point of inside) {
    if (at(point, 1) < floor) {
      area += (reference[0] - at(point, 0)) * (floor - at(point, 1));
      floor = at(point, 1);
    }
  }

  return area;
}
