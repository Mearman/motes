import { atan2 } from "@mearman/motes-wasm";
import { add, cross, dot3, normalise, scale } from "./camera.ts";
import type { Ray, Vector3 } from "./camera.ts";

/**
 * A geodesic sphere's cells as polygons on the unit sphere. The sphere's cells are the vertices of a triangulated icosahedron, so the polygon of a cell is the dual face around it: one corner per triangle the cell belongs to, at the normalised centroid of the triangle. Three cells share each corner, computed from the same three centres summed in the same order, so neighbouring polygons share their corners exactly and the polygons cover the sphere without gaps or overlaps.
 */
export interface CellPolygons {
  /** The corner positions, three coordinates each. */
  readonly corners: Float64Array;
  /** The corners of each polygon in order around its cell (anticlockwise seen from outside): polygon `c` is `cornerIndices[polygonStart[c] .. polygonStart[c + 1])`. */
  readonly cornerIndices: Uint32Array;
  /** Length cellCount + 1. */
  readonly polygonStart: Uint32Array;
}

/** What building the polygons needs of a sphere: the centres the engine reports and its neighbour lists. */
export interface SphereCells {
  /** The number of cells. */
  readonly cellCount: number;
  /** Every cell's centre, a unit vector, three coordinates each. */
  readonly centres: ArrayLike<number>;
  /**
   * The neighbours of a cell, as the engine's topology gives them.
   * @param cell - A cell.
   * @returns Its neighbours.
   */
  readonly neighbours: (cell: number) => ArrayLike<number>;
}

const DIMENSIONS = 3;

function centreOf(cells: SphereCells, cell: number): Vector3 {
  const start = cell * DIMENSIONS;
  const x = cells.centres[start];
  const y = cells.centres[start + 1];
  const z = cells.centres[start + 2];
  if (x === undefined || y === undefined || z === undefined) {
    throw new RangeError(`no centre for cell ${String(cell)}`);
  }

  return [x, y, z];
}

/**
 * Orders a cell's neighbours anticlockwise around it, seen from outside the sphere, starting from its lowest-numbered neighbour. The comparison uses only products and sums, so the order is the same in every engine.
 * @param cells - The sphere.
 * @param cell - The cell.
 * @returns Its neighbours in order.
 */
export function neighboursAround(cells: SphereCells, cell: number): number[] {
  const normal = centreOf(cells, cell);
  const list = Array.from(cells.neighbours(cell));
  const [first] = list.toSorted((a, b) => a - b);
  if (first === undefined) {
    return [];
  }
  // A tangent frame: u towards the first neighbour, v a quarter turn anticlockwise from it.
  const toward = (other: number): Vector3 => add(centreOf(cells, other), scale(normal, -1));
  const u = toward(first);
  const v = cross(normal, u);
  const angleKey = (
    other: number,
  ): { readonly half: number; readonly x: number; readonly y: number } => {
    const offset = toward(other);
    const x = dot3(offset, u);
    const y = dot3(offset, v);

    return { half: y > 0 || (y === 0 && x > 0) ? 0 : 1, x, y };
  };

  return list.toSorted((a, b) => {
    const ka = angleKey(a);
    const kb = angleKey(b);
    if (ka.half !== kb.half) {
      return ka.half - kb.half;
    }

    // Within a half plane, a comes first when b lies anticlockwise of it.
    return kb.x * ka.y - kb.y * ka.x;
  });
}

/**
 * The polygon of every cell of a geodesic sphere, from the engine's own centres and neighbours.
 * @param cells - The sphere.
 * @returns The polygons.
 * @throws RangeError when a cell's neighbours do not form a ring around it, which a geodesic sphere's never fail to.
 */
export function cellPolygons(cells: SphereCells): CellPolygons {
  const cornerOf = new Map<string, number>();
  const corners: number[] = [];
  const indices: number[] = [];
  const starts = [0];
  for (let cell = 0; cell < cells.cellCount; cell++) {
    const ring = neighboursAround(cells, cell);
    for (const [at, neighbour] of ring.entries()) {
      const next = ring[(at + 1) % ring.length] ?? neighbour;
      if (!Array.from(cells.neighbours(neighbour)).includes(next)) {
        throw new RangeError(
          `cells ${String(neighbour)} and ${String(next)} around ${String(cell)} are not neighbours`,
        );
      }
      const triangle = [cell, neighbour, next].toSorted((a, b) => a - b);
      const key = triangle.join(",");
      let corner = cornerOf.get(key);
      if (corner === undefined) {
        const [a = 0, b = 0, c = 0] = triangle;
        const point = normalise(
          add(add(centreOf(cells, a), centreOf(cells, b)), centreOf(cells, c)),
        );
        corner = corners.length / DIMENSIONS;
        corners.push(...point);
        cornerOf.set(key, corner);
      }
      indices.push(corner);
    }
    starts.push(indices.length);
  }

  return {
    cornerIndices: Uint32Array.from(indices),
    corners: Float64Array.from(corners),
    polygonStart: Uint32Array.from(starts),
  };
}

/** A triangle mesh a renderer draws in one call: each cell's polygon as a fan of triangles from the cell's centre, every vertex tagged with its cell so its colour is read per cell. */
export interface CellMesh {
  /** Three coordinates per vertex, three vertices per triangle. */
  readonly positions: Float32Array;
  /** The cell of each vertex. */
  readonly cells: Uint32Array;
  /** The number of vertices. */
  readonly vertexCount: number;
}

const TRIANGLE = 3;

/**
 * The triangles of a sphere's polygons.
 * @param cells - The sphere.
 * @param polygons - Its polygons, from {@link cellPolygons}.
 * @returns The mesh.
 */
export function cellMesh(cells: SphereCells, polygons: CellPolygons): CellMesh {
  const positions: number[] = [];
  const owners: number[] = [];
  const cornerAt = (index: number): Vector3 => {
    const x = polygons.corners[index * DIMENSIONS];
    const y = polygons.corners[index * DIMENSIONS + 1];
    const z = polygons.corners[index * DIMENSIONS + 2];
    if (x === undefined || y === undefined || z === undefined) {
      throw new RangeError(`no corner ${String(index)}`);
    }

    return [x, y, z];
  };
  for (let cell = 0; cell < cells.cellCount; cell++) {
    const start = polygons.polygonStart[cell] ?? 0;
    const end = polygons.polygonStart[cell + 1] ?? start;
    const centre = centreOf(cells, cell);
    for (let at = start; at < end; at++) {
      const from = polygons.cornerIndices[at] ?? 0;
      const to = polygons.cornerIndices[at + 1 < end ? at + 1 : start] ?? 0;
      positions.push(...centre, ...cornerAt(from), ...cornerAt(to));
      owners.push(cell, cell, cell);
    }
  }

  return {
    cells: Uint32Array.from(owners),
    positions: Float32Array.from(positions),
    vertexCount: owners.length,
  };
}

/**
 * The area of a spherical triangle on the unit sphere (Van Oosterom and Strackee's formula).
 * @param a - A corner, a unit vector.
 * @param b - The next corner.
 * @param c - The last corner.
 * @returns The area, which is the triangle's spherical excess.
 */
export function sphericalTriangleArea(a: Vector3, b: Vector3, c: Vector3): number {
  const numerator = Math.abs(dot3(a, cross(b, c)));
  const denominator = 1 + dot3(a, b) + dot3(b, c) + dot3(c, a);

  return 2 * atan2(numerator, denominator);
}

/**
 * Where a ray first meets the unit sphere.
 * @param ray - The ray.
 * @returns The point, or `undefined` when the ray misses.
 */
export function hitSphere(ray: Ray): Vector3 | undefined {
  const b = dot3(ray.origin, ray.direction);
  const c = dot3(ray.origin, ray.origin) - 1;
  const discriminant = b * b - c;
  if (discriminant < 0) {
    return undefined;
  }
  const distance = -b - Math.sqrt(discriminant);
  if (distance < 0) {
    return undefined;
  }

  return add(ray.origin, scale(ray.direction, distance));
}

/**
 * The cell whose centre is nearest a point of the sphere, the rule the engine's `cellContaining` follows (the largest dot product, the lowest cell on a tie).
 * @param centres - Every cell's centre, three coordinates each.
 * @param point - The point.
 * @returns The cell.
 */
export function nearestCell(centres: ArrayLike<number>, point: Vector3): number {
  let best = 0;
  let bestDot = Number.NEGATIVE_INFINITY;
  for (let cell = 0; cell * DIMENSIONS < centres.length; cell++) {
    const start = cell * DIMENSIONS;
    const value =
      (centres[start] ?? 0) * point[0] +
      (centres[start + 1] ?? 0) * point[1] +
      (centres[start + 2] ?? 0) * point[2];
    if (value > bestDot) {
      bestDot = value;
      best = cell;
    }
  }

  return best;
}

/** The number of cells of a geodesic sphere of a frequency: ten times its square plus two. */
const CELLS_PER_SQUARED_FREQUENCY = 10;
const POLE_CELLS = 2;

/**
 * The subdivision frequency of a geodesic sphere with a number of cells.
 * @param cellCount - The number of cells.
 * @returns The frequency.
 * @throws RangeError when no geodesic sphere has that many cells.
 */
export function frequencyOf(cellCount: number): number {
  const frequency = Math.round(Math.sqrt((cellCount - POLE_CELLS) / CELLS_PER_SQUARED_FREQUENCY));
  if (
    frequency < 1 ||
    CELLS_PER_SQUARED_FREQUENCY * frequency * frequency + POLE_CELLS !== cellCount
  ) {
    throw new RangeError(`no geodesic sphere has ${String(cellCount)} cells`);
  }

  return frequency;
}

/** The number of triangles a sphere's mesh has: one per side of every polygon, so twice the sphere's undirected neighbour pairs. */
export function meshTriangles(mesh: CellMesh): number {
  return mesh.vertexCount / TRIANGLE;
}
