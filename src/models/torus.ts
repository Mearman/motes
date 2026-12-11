import { createCubicLattice } from "../core/cubic-lattice.ts";
import type { CubicLattice, Neighbourhood } from "../core/cubic-lattice.ts";
import { hypot } from "../core/math.ts";

/**
 * A point of a square torus, in cell units.
 */
export interface Point {
  /** The first coordinate. */
  readonly x: number;
  /** The second coordinate. */
  readonly y: number;
}

/**
 * A square two-dimensional lattice whose both axes wrap.
 * @param size - The number of cells along each axis.
 * @param neighbourhood - Which cells count as neighbours.
 * @returns The lattice.
 */
export function squareTorus(size: number, neighbourhood: Neighbourhood): CubicLattice {
  return createCubicLattice(
    [
      { size, wrap: true },
      { size, wrap: true },
    ],
    neighbourhood,
  );
}

/**
 * Folds a coordinate onto a torus axis.
 * @param value - Any finite coordinate.
 * @param size - The length of the axis.
 * @returns The equivalent coordinate in [0, size).
 */
export function wrapCoordinate(value: number, size: number): number {
  return ((value % size) + size) % size;
}

/**
 * The shortest signed difference between two coordinates along a torus axis.
 * @param difference - The plain difference of the two coordinates.
 * @param size - The length of the axis.
 * @returns The equivalent difference in [-size/2, size/2].
 */
export function wrapDelta(difference: number, size: number): number {
  const half = size / 2;
  if (difference > half) {
    return difference - size;
  }
  if (difference < -half) {
    return difference + size;
  }

  return difference;
}

/**
 * The shortest distance between two points of a torus.
 * @param a - The first point.
 * @param b - The second point.
 * @param size - The side of the torus.
 * @returns The Euclidean length of the shortest path.
 */
export function torusDistance(a: Point, b: Point, size: number): number {
  return hypot(wrapDelta(b.x - a.x, size), wrapDelta(b.y - a.y, size));
}

/**
 * The mean over points of the distance to the nearest other point.
 * @param points - The points.
 * @param size - The side of the torus.
 * @returns The mean distance, or 0 when there are fewer than two points.
 */
export function meanNearestNeighbour(points: readonly Point[], size: number): number {
  if (points.length < 2) {
    return 0;
  }
  let total = 0;
  for (const [index, point] of points.entries()) {
    let nearest = Number.POSITIVE_INFINITY;
    for (const [other, candidate] of points.entries()) {
      if (other !== index) {
        nearest = Math.min(nearest, torusDistance(point, candidate, size));
      }
    }
    total += nearest;
  }

  return total / points.length;
}

/**
 * The sizes of the groups of points that are linked, directly or through others, by lying within a distance of each other.
 * @param points - The points.
 * @param size - The side of the torus.
 * @param linkDistance - Two points at most this far apart are in the same group.
 * @returns The group sizes in descending order.
 */
export function groupSizes(points: readonly Point[], size: number, linkDistance: number): number[] {
  const parent = points.map((_, index) => index);
  const root = (index: number): number => {
    let current = index;
    while ((parent[current] ?? current) !== current) {
      current = parent[current] ?? current;
    }

    return current;
  };
  for (const [index, point] of points.entries()) {
    for (const [other, candidate] of points.entries()) {
      if (other > index && torusDistance(point, candidate, size) <= linkDistance) {
        parent[root(other)] = root(index);
      }
    }
  }
  const sizes = new Map<number, number>();
  for (const index of parent.keys()) {
    const group = root(index);
    sizes.set(group, (sizes.get(group) ?? 0) + 1);
  }

  return [...sizes.values()].toSorted((a, b) => b - a);
}
