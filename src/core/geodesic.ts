import { powInt } from "./math.ts";
import { createTopology } from "./topology.ts";
import type { Cell, Space } from "./topology.ts";

const DIMENSIONS = 3;

/**
 * The shape of a geodesic sphere.
 */
export interface GeodesicOptions {
  /** How many segments each icosahedron edge is divided into. A positive integer; 1 is the icosahedron itself. */
  readonly frequency: number;
}

/**
 * A space whose cells are the vertices of a subdivided icosahedron, projected onto the unit sphere. Twelve cells (the icosahedron corners) have five neighbours and every other cell has six.
 */
export interface GeodesicSphere extends Space {
  /** Always 3: a centre is a unit vector. */
  readonly dimensions: typeof DIMENSIONS;
}

const FIVE = 5;
const CELL_COUNT_FACTOR = 10;
const EXTRA_CELLS = 2;
const GOLDEN_RATIO = (1 + Math.sqrt(FIVE)) / 2;

type Vector = readonly [number, number, number];

const SIGNS = [-1, 1] as const;
/** The squared length of an icosahedron edge: the corners (0, 1, phi) and (0, -1, phi) are 2 apart. */
const EDGE_LENGTH_SQUARED = 4;
/** Far below the gap between the edge length and the next distance between corners, far above rounding error. */
const EDGE_TOLERANCE = 1e-9;

/** The twelve icosahedron corners, before normalisation: the cyclic permutations of (0, +-1, +-phi), ordered by permutation and then by the signs of the two non-zero coordinates. The cell numbering depends on this order. */
const CORNERS: readonly Vector[] = SIGNS.flatMap((first) =>
  SIGNS.flatMap((second): Vector[] => [
    [0, first, second * GOLDEN_RATIO],
    [first, second * GOLDEN_RATIO, 0],
    [second * GOLDEN_RATIO, 0, first],
  ]),
);

function squaredDistance(a: Vector, b: Vector): number {
  return (
    (a[0] - b[0]) * (a[0] - b[0]) + (a[1] - b[1]) * (a[1] - b[1]) + (a[2] - b[2]) * (a[2] - b[2])
  );
}

function adjacent(a: Vector, b: Vector): boolean {
  return Math.abs(squaredDistance(a, b) - EDGE_LENGTH_SQUARED) < EDGE_TOLERANCE;
}

/** The twenty faces as corner index triples: every triple of mutually adjacent corners, in ascending lexicographic order. The cell numbering depends on this order. */
const FACES: readonly (readonly [number, number, number])[] = CORNERS.flatMap((cornerA, a) =>
  CORNERS.flatMap((cornerB, b) =>
    CORNERS.flatMap((cornerC, c): [number, number, number][] =>
      a < b &&
      b < c &&
      adjacent(cornerA, cornerB) &&
      adjacent(cornerB, cornerC) &&
      adjacent(cornerA, cornerC)
        ? [[a, b, c]]
        : [],
    ),
  ),
);

function corner(index: number): Vector {
  const vector = CORNERS[index];
  if (vector === undefined) {
    throw new Error(`no icosahedron corner ${String(index)}`);
  }

  return vector;
}

/**
 * Creates a geodesic sphere.
 *
 * Each face is subdivided into `frequency` squared small triangles. A vertex is identified by the integer weights it gives the corners of its face (weights summing to `frequency`), keyed by the corners with a non-zero weight, so a vertex on an edge or corner shared by several faces is the same cell whichever face reaches it, with no float comparison.
 *
 * Cells are numbered in order of first appearance, walking the faces in the order of `FACES` and, within a face, the weights (a, b, c) on its three corners with b ascending and then c ascending (a is the remainder). The numbering, the neighbour lists and the centres therefore depend only on `frequency`.
 * @param options - The frequency.
 * @returns The sphere. A centre is a unit vector, and a point belongs to the cell whose centre has the largest dot product with it.
 * @throws RangeError when the frequency is not a positive integer.
 */
export function createGeodesicSphere(options: GeodesicOptions): GeodesicSphere {
  const { frequency } = options;
  if (!Number.isInteger(frequency) || frequency < 1) {
    throw new RangeError(`frequency must be a positive integer, received ${String(frequency)}`);
  }

  const cellCount = CELL_COUNT_FACTOR * powInt(frequency, 2) + EXTRA_CELLS;
  const centres: Vector[] = [];
  const cellOfKey = new Map<string, Cell>();
  const neighbourSets: Set<Cell>[] = Array.from({ length: cellCount }, () => new Set<Cell>());

  function link(a: Cell, b: Cell): void {
    neighbourSets[a]?.add(b);
    neighbourSets[b]?.add(a);
  }

  for (const [cornerA, cornerB, cornerC] of FACES) {
    const vectorA = corner(cornerA);
    const vectorB = corner(cornerB);
    const vectorC = corner(cornerC);
    // The cell of the vertex with weights (frequency - b - c, b, c) on the face's corners.
    const cellOf = (b: number, c: number): Cell => {
      const a = frequency - b - c;
      const key = [
        [cornerA, a],
        [cornerB, b],
        [cornerC, c],
      ]
        .filter(([, weight]) => weight !== 0)
        .sort(([left = 0], [right = 0]) => left - right)
        .map(([index, weight]) => `${String(index)}:${String(weight)}`)
        .join("|");
      const known = cellOfKey.get(key);
      if (known !== undefined) {
        return known;
      }
      const x = a * vectorA[0] + b * vectorB[0] + c * vectorC[0];
      const y = a * vectorA[1] + b * vectorB[1] + c * vectorC[1];
      const z = a * vectorA[2] + b * vectorB[2] + c * vectorC[2];
      const length = Math.sqrt(x * x + y * y + z * z);
      const cell = centres.length;
      centres.push([x / length, y / length, z / length]);
      cellOfKey.set(key, cell);

      return cell;
    };
    // Number the vertices of the face first, in the documented order, then link the three sides of each upward small triangle (b, c), (b + 1, c), (b, c + 1). Every edge of the subdivision is a side of an upward triangle, so downward triangles add nothing.
    for (let b = 0; b <= frequency; b++) {
      for (let c = 0; c <= frequency - b; c++) {
        cellOf(b, c);
      }
    }
    for (let b = 0; b < frequency; b++) {
      for (let c = 0; c < frequency - b; c++) {
        const origin = cellOf(b, c);
        const alongB = cellOf(b + 1, c);
        const alongC = cellOf(b, c + 1);
        link(origin, alongB);
        link(origin, alongC);
        link(alongB, alongC);
      }
    }
  }

  const topology = createTopology(neighbourSets.map((set) => [...set].sort((a, b) => a - b)));

  function centreOf(cell: Cell): readonly number[] {
    const centre = centres[cell];
    if (centre === undefined) {
      throw new RangeError(`no cell ${String(cell)}`);
    }

    return [...centre];
  }

  function cellContaining(point: readonly number[]): Cell | undefined {
    const [x, y, z] = point;
    if (point.length !== DIMENSIONS || x === undefined || y === undefined || z === undefined) {
      throw new RangeError(
        `expected ${String(DIMENSIONS)} coordinates, received ${String(point.length)}`,
      );
    }
    if (x === 0 && y === 0 && z === 0) {
      throw new RangeError("the zero vector has no direction");
    }
    let best = 0;
    let bestDot = -Infinity;
    for (const [cell, centre] of centres.entries()) {
      const dot = x * centre[0] + y * centre[1] + z * centre[2];
      if (dot > bestDot) {
        bestDot = dot;
        best = cell;
      }
    }

    return best;
  }

  return { ...topology, cellContaining, centreOf, dimensions: DIMENSIONS };
}
