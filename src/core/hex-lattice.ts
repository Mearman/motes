import type { Cell, Space } from "./topology.ts";
import { createTopology } from "./topology.ts";

/**
 * The shape of a hexagonal lattice.
 */
export interface HexLatticeOptions {
  /** The number of cells along the q axis. A positive integer. */
  readonly columns: number;
  /** The number of cells along the r axis. A positive integer. */
  readonly rows: number;
  /** Whether the q axis wraps around. */
  readonly wrapQ: boolean;
  /** Whether the r axis wraps around. */
  readonly wrapR: boolean;
}

/**
 * A space of pointy-top hexagons of circumradius 1 in axial coordinates (q, r). Cell `q + r * columns` is centred at x = sqrt(3) * (q + r / 2), y = 1.5 * r. A wrapped axis makes the grid a periodic parallelogram.
 */
export interface HexLattice extends Space {
  /** Always 2. */
  readonly dimensions: 2;
  /**
   * The axial coordinates of a cell.
   * @param cell - A cell of this lattice.
   * @returns The pair [q, r], with q in [0, columns) and r in [0, rows).
   */
  coordinatesOf: (cell: Cell) => readonly [number, number];
  /**
   * The cell at some axial coordinates.
   * @param q - An integer. A wrapping axis folds an out-of-range value back into range.
   * @param r - An integer, folded likewise.
   * @returns The cell, or `undefined` when a non-wrapping axis is out of range.
   */
  cellAt: (q: number, r: number) => Cell | undefined;
}

const THREE = 3;
const SQRT_THREE = Math.sqrt(THREE);
const ROW_SPACING = 1.5;
const HALF = 0.5;
const POINT_LENGTH = 2;

/** The six axial steps to the adjacent hexagons. */
const STEPS: readonly (readonly [number, number])[] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, -1],
  [-1, 1],
];

function checkSize(name: string, size: number): void {
  if (!Number.isInteger(size) || size < 1) {
    throw new RangeError(`${name} must be a positive integer, received ${String(size)}`);
  }
}

/**
 * Creates a hexagonal lattice.
 * @param options - The sizes and which axes wrap.
 * @returns The lattice, with cells numbered q fastest. Each interior cell has six neighbours. Where a wrapped axis is so short that two steps reach the same cell (size 1 or 2) or the cell itself, the duplicate and the self link are dropped, so the topology invariants still hold.
 * @throws RangeError when a size is not a positive integer.
 */
export function createHexLattice(options: HexLatticeOptions): HexLattice {
  const { columns, rows, wrapQ, wrapR } = options;
  checkSize("columns", columns);
  checkSize("rows", rows);

  function fold(value: number, size: number, wrap: boolean): number | undefined {
    if (wrap) {
      return ((value % size) + size) % size;
    }

    return value < 0 || value >= size ? undefined : value;
  }

  function cellAt(q: number, r: number): Cell | undefined {
    const foldedQ = fold(q, columns, wrapQ);
    const foldedR = fold(r, rows, wrapR);

    return foldedQ === undefined || foldedR === undefined ? undefined : foldedQ + foldedR * columns;
  }

  function coordinatesOf(cell: Cell): readonly [number, number] {
    return [cell % columns, Math.floor(cell / columns)];
  }

  const lists = Array.from({ length: columns * rows }, (_, cell) => {
    const [q, r] = coordinatesOf(cell);
    const found = new Set<Cell>();
    for (const [dq, dr] of STEPS) {
      const neighbour = cellAt(q + dq, r + dr);
      if (neighbour !== undefined && neighbour !== cell) {
        found.add(neighbour);
      }
    }

    return [...found].sort((a, b) => a - b);
  });

  function centreOf(cell: Cell): readonly number[] {
    const [q, r] = coordinatesOf(cell);

    return [SQRT_THREE * (q + r * HALF), ROW_SPACING * r];
  }

  function cellContaining(point: readonly number[]): Cell | undefined {
    const [x, y] = point;
    if (point.length !== POINT_LENGTH || x === undefined || y === undefined) {
      throw new RangeError(
        `expected ${String(POINT_LENGTH)} coordinates, received ${String(point.length)}`,
      );
    }
    const fractionalR = y / ROW_SPACING;
    const fractionalQ = x / SQRT_THREE - fractionalR * HALF;
    // Cube rounding: round all three of q, r and s = -q - r, then recompute the one with the largest rounding error from the other two so that q + r + s stays 0.
    let q = Math.round(fractionalQ);
    let r = Math.round(fractionalR);
    const s = Math.round(-fractionalQ - fractionalR);
    const errorQ = Math.abs(q - fractionalQ);
    const errorR = Math.abs(r - fractionalR);
    const errorS = Math.abs(s + fractionalQ + fractionalR);
    if (errorQ > errorR && errorQ > errorS) {
      q = -r - s;
    } else if (errorR > errorS) {
      r = -q - s;
    }

    return cellAt(q, r);
  }

  return {
    ...createTopology(lists),
    cellAt,
    cellContaining,
    centreOf,
    coordinatesOf,
    dimensions: 2,
  };
}
