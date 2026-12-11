import { describe, expect, it } from "vitest";
import { createGeodesicSphere, powInt } from "../src/core/index.ts";
import { violations } from "./support/topology-invariants.ts";

const MAX_FREQUENCY = 6;
const FREQUENCIES = Array.from({ length: MAX_FREQUENCY }, (_, index) => index + 1);
const FACE_COUNT = 20;
const CELL_COUNT_FACTOR = 10;
const EXTRA_CELLS = 2;
const PENTAGON_COUNT = 12;
const FIVE = 5;
const SIX = 6;
const UNIT_TOLERANCE = 1e-12;
const TIE_TOLERANCE = 1e-12;
const VECTOR_LENGTH = 3;
/** An icosahedron has 30 edges, each counted once from each end in the edge list. */
const ICOSAHEDRON_EDGES = 30;
/** A length that is not 1, to show the lookup depends only on direction. */
const DIRECTION_SCALE = 7.5;

function lengthOf(vector: readonly number[]): number {
  return Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
}

function dot(a: readonly number[], b: readonly number[]): number {
  return a.reduce((sum, value, index) => sum + value * (b[index] ?? 0), 0);
}

describe("geodesic sphere structure", () => {
  it("holds the topology invariants and the Euler characteristic for every frequency", () => {
    const broken: string[] = [];
    for (const frequency of FREQUENCIES) {
      const sphere = createGeodesicSphere({ frequency });
      const label = `frequency ${String(frequency)}`;
      for (const message of violations(sphere)) {
        broken.push(`${label}: ${message}`);
      }
      const vertices = CELL_COUNT_FACTOR * powInt(frequency, 2) + EXTRA_CELLS;
      if (sphere.cellCount !== vertices) {
        broken.push(`${label}: wrong cell count ${String(sphere.cellCount)}`);
      }
      const euler = sphere.cellCount - sphere.edgeCount / 2 + FACE_COUNT * powInt(frequency, 2);
      if (euler !== 2) {
        broken.push(`${label}: Euler characteristic ${String(euler)}`);
      }
      let pentagons = 0;
      for (let cell = 0; cell < sphere.cellCount; cell++) {
        const degree = sphere.neighbours(cell).length;
        if (degree === FIVE) {
          pentagons++;
        } else if (degree !== SIX) {
          broken.push(`${label}: cell ${String(cell)} has ${String(degree)} neighbours`);
        }
      }
      if (pentagons !== PENTAGON_COUNT) {
        broken.push(`${label}: ${String(pentagons)} cells with five neighbours`);
      }
    }
    expect(broken).toEqual([]);
  });

  it("is the icosahedron at frequency one", () => {
    const sphere = createGeodesicSphere({ frequency: 1 });
    expect(sphere.cellCount).toBe(PENTAGON_COUNT);
    expect(sphere.edgeCount).toBe(2 * ICOSAHEDRON_EDGES);
  });

  it("builds identical structure and centres every time, from the frequency alone", () => {
    for (const frequency of FREQUENCIES) {
      const first = createGeodesicSphere({ frequency });
      const second = createGeodesicSphere({ frequency });
      expect(Array.from(second.rowStart)).toEqual(Array.from(first.rowStart));
      expect(Array.from(second.targets)).toEqual(Array.from(first.targets));
      const centres = (sphere: typeof first): number[] =>
        Array.from({ length: sphere.cellCount }, (_, cell) => sphere.centreOf(cell)).flat();
      expect(centres(second)).toEqual(centres(first));
    }
  });
});

describe("geodesic sphere embedding", () => {
  it("places every centre on the unit sphere and finds each cell from its centre", () => {
    const broken: string[] = [];
    for (const frequency of FREQUENCIES) {
      const sphere = createGeodesicSphere({ frequency });
      for (let cell = 0; cell < sphere.cellCount; cell++) {
        const centre = sphere.centreOf(cell);
        if (centre.length !== VECTOR_LENGTH) {
          broken.push(`frequency ${String(frequency)}: cell ${String(cell)} centre length`);
        }
        if (Math.abs(lengthOf(centre) - 1) > UNIT_TOLERANCE) {
          broken.push(`frequency ${String(frequency)}: cell ${String(cell)} is not a unit vector`);
        }
        if (sphere.cellContaining(centre) !== cell) {
          broken.push(
            `frequency ${String(frequency)}: cell ${String(cell)} not found from its centre`,
          );
        }
        const scaled = centre.map((value) => value * DIRECTION_SCALE);
        if (sphere.cellContaining(scaled) !== cell) {
          broken.push(`frequency ${String(frequency)}: cell ${String(cell)} depends on length`);
        }
      }
    }
    expect(broken).toEqual([]);
  });

  it("breaks ties to the lowest cell number", () => {
    const sphere = createGeodesicSphere({ frequency: 1 });
    // The direction of an icosahedron edge midpoint is equally near both ends of the edge.
    const direction = [0, 1, 0];
    const dots = Array.from({ length: sphere.cellCount }, (_, cell) =>
      dot(sphere.centreOf(cell), direction),
    );
    const best = Math.max(...dots);
    const tied = dots.flatMap((value, cell) => (best - value <= TIE_TOLERANCE ? [cell] : []));
    expect(tied.length).toBeGreaterThan(1);
    expect(sphere.cellContaining(direction)).toBe(Math.min(...tied));
  });

  it("rejects a zero vector, a wrong-length point and a bad frequency", () => {
    const sphere = createGeodesicSphere({ frequency: 2 });
    expect(() => sphere.cellContaining([0, 0, 0])).toThrow(RangeError);
    expect(() => sphere.cellContaining([1, 0])).toThrow(RangeError);
    expect(() => createGeodesicSphere({ frequency: 0 })).toThrow(RangeError);
    expect(() => createGeodesicSphere({ frequency: -1 })).toThrow(RangeError);
    expect(() => createGeodesicSphere({ frequency: 1.5 })).toThrow(RangeError);
    expect(() => createGeodesicSphere({ frequency: Number.NaN })).toThrow(RangeError);
  });
});
