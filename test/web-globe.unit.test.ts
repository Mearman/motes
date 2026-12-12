import { describe, expect, it } from "vitest";
import { createGeodesicSphere, createModelWorld } from "@mearman/motes-wasm";
import type { GeodesicSphere } from "@mearman/motes-wasm";
import { rayThrough } from "../src/web/camera.ts";
import type { Vector3 } from "../src/web/camera.ts";
import {
  cellMesh,
  cellPolygons,
  frequencyOf,
  hitSphere,
  meshTriangles,
  nearestCell,
  neighboursAround,
  sphericalTriangleArea,
} from "../src/web/globe.ts";
import type { SphereCells } from "../src/web/globe.ts";
import cases from "./fixtures/web-world-view-cases.json" with { type: "json" };

/** Frequencies from the icosahedron itself to the planet's default. */
const FREQUENCIES = cases.globe.frequencies;
const PENTAGONS = 12;
const HEXAGON = 6;
const PENTAGON = 5;
/** A unit sphere's area, four pi. */
const SPHERE_AREA = 2 * (2 * Math.PI);
const AREA_DIGITS = 9;
const EULER = 2;
const PICK_DISTANCE = 3;
const DIMENSIONS = 3;

function triple(values: readonly number[]): Vector3 {
  const [x = 0, y = 0, z = 0] = values;

  return [x, y, z];
}

function cellsOf(sphere: GeodesicSphere): SphereCells {
  const centres: number[] = [];
  for (let cell = 0; cell < sphere.cellCount; cell++) {
    centres.push(...sphere.centreOf(cell));
  }

  return { cellCount: sphere.cellCount, centres, neighbours: (cell) => sphere.neighbours(cell) };
}

function corner(polygons: ReturnType<typeof cellPolygons>, index: number): Vector3 {
  const at = index * DIMENSIONS;

  return [polygons.corners[at] ?? 0, polygons.corners[at + 1] ?? 0, polygons.corners[at + 2] ?? 0];
}

function centre(cells: SphereCells, cell: number): Vector3 {
  const at = cell * DIMENSIONS;

  return [cells.centres[at] ?? 0, cells.centres[at + 1] ?? 0, cells.centres[at + 2] ?? 0];
}

describe("the polygons of a geodesic sphere", () => {
  for (const frequency of FREQUENCIES) {
    describe(`at frequency ${String(frequency)}`, () => {
      const sphere = createGeodesicSphere({ frequency });
      const cells = cellsOf(sphere);
      const polygons = cellPolygons(cells);
      const sides = (cell: number): number =>
        (polygons.polygonStart[cell + 1] ?? 0) - (polygons.polygonStart[cell] ?? 0);

      it("gives every cell a polygon: twelve pentagons, every other cell a hexagon", () => {
        const counts = Array.from({ length: cells.cellCount }, (_, cell) => sides(cell));
        expect(counts.filter((count) => count === PENTAGON)).toHaveLength(PENTAGONS);
        expect(counts.filter((count) => count === HEXAGON)).toHaveLength(
          cells.cellCount - PENTAGONS,
        );
      });

      it("shares every polygon edge between exactly two cells, which are neighbours", () => {
        const owners = new Map<string, number[]>();
        for (let cell = 0; cell < cells.cellCount; cell++) {
          const start = polygons.polygonStart[cell] ?? 0;
          const count = sides(cell);
          for (let at = 0; at < count; at++) {
            const a = polygons.cornerIndices[start + at] ?? 0;
            const b = polygons.cornerIndices[start + ((at + 1) % count)] ?? 0;
            const key = [a, b].toSorted((x, y) => x - y).join(",");
            owners.set(key, [...(owners.get(key) ?? []), cell]);
          }
        }
        for (const list of owners.values()) {
          expect(list).toHaveLength(2);
          const [first = 0, second = 0] = list;
          expect(Array.from(cells.neighbours(first))).toContain(second);
        }
        // Euler's formula for the polyhedron of polygons: corners - edges + faces = 2.
        expect(polygons.corners.length / DIMENSIONS - owners.size + cells.cellCount).toBe(EULER);
      });

      it("covers the sphere exactly, with no gap or overlap", () => {
        let area = 0;
        for (let cell = 0; cell < cells.cellCount; cell++) {
          const start = polygons.polygonStart[cell] ?? 0;
          const count = sides(cell);
          for (let at = 0; at < count; at++) {
            area += sphericalTriangleArea(
              centre(cells, cell),
              corner(polygons, polygons.cornerIndices[start + at] ?? 0),
              corner(polygons, polygons.cornerIndices[start + ((at + 1) % count)] ?? 0),
            );
          }
        }
        expect(area).toBeCloseTo(SPHERE_AREA, AREA_DIGITS);
      });

      it("orders each ring anticlockwise seen from outside", () => {
        for (let cell = 0; cell < cells.cellCount; cell++) {
          const ring = neighboursAround(cells, cell);
          const normal = centre(cells, cell);
          for (const [at, neighbour] of ring.entries()) {
            const a = centre(cells, neighbour);
            const b = centre(cells, ring[(at + 1) % ring.length] ?? 0);
            const turn =
              normal[0] * (a[1] * b[2] - a[2] * b[1]) +
              normal[1] * (a[2] * b[0] - a[0] * b[2]) +
              normal[2] * (a[0] * b[1] - a[1] * b[0]);
            expect(turn).toBeGreaterThan(0);
          }
        }
      });

      it("draws one triangle per polygon side, every vertex tagged with its cell", () => {
        const mesh = cellMesh(cells, polygons);
        expect(meshTriangles(mesh)).toBe(sphere.edgeCount);
        expect(mesh.positions).toHaveLength(mesh.vertexCount * DIMENSIONS);
        expect(new Set(mesh.cells).size).toBe(cells.cellCount);
      });

      it("recovers its frequency from its number of cells", () => {
        expect(frequencyOf(cells.cellCount)).toBe(frequency);
      });
    });
  }

  it("refuses a number of cells no geodesic sphere has", () => {
    expect(() => frequencyOf(cases.globe.notASphere)).toThrow(RangeError);
  });

  it("matches the planet model's own space, centre for centre", () => {
    using world = createModelWorld("planet", { size: cases.globe.planetFrequency }, 1);
    const { cellCount, centres } = world.space();
    const sphere = createGeodesicSphere({ frequency: frequencyOf(cellCount) });
    expect(Array.from(cellsOf(sphere).centres)).toEqual(Array.from(centres));
  });
});

describe("picking a cell of the globe", () => {
  it("finds the cell the engine says contains the point under the pointer", () => {
    const sphere = createGeodesicSphere({ frequency: cases.globe.pickFrequency });
    const { centres } = cellsOf(sphere);
    for (const { pitch, x, y, yaw } of cases.globe.picks) {
      const camera = { distance: PICK_DISTANCE, pitch, target: [0, 0, 0] as const, yaw };
      const ray = rayThrough(camera, 1, { x, y });
      const hit = hitSphere(ray);
      if (hit === undefined) {
        throw new Error("a ray near the centre of the picture meets the globe");
      }
      expect(nearestCell(centres, hit)).toBe(sphere.cellContaining([...hit]));
    }
  });

  it("misses when the ray passes beside the sphere", () => {
    for (const { direction, origin } of cases.globe.misses) {
      expect(hitSphere({ direction: triple(direction), origin: triple(origin) })).toBeUndefined();
    }
  });
});
