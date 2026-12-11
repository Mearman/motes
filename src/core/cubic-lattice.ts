import { powInt } from "./math.ts";
import { createTopology } from "./topology.ts";
import type { Cell, Space } from "./topology.ts";

/**
 * One axis of a cubic lattice.
 */
export interface Axis {
  /** The number of cells along the axis. At least 1. */
  readonly size: number;
  /** Whether the axis wraps around, so its last cell neighbours its first. */
  readonly wrap: boolean;
}

/**
 * Which cells touch a cell: those sharing a face (`von-neumann`, at most 2N neighbours) or those sharing any corner, edge or face (`moore`, at most 3^N - 1).
 */
export type Neighbourhood = "moore" | "von-neumann";

/**
 * A space whose cells sit on an N-dimensional integer grid. A cell's centre is its integer coordinates, and a point belongs to the cell whose centre is nearest.
 */
export interface CubicLattice extends Space {
  /** The number of dimensions N. */
  readonly dimensions: number;
  /** The axes, in coordinate order. */
  readonly axes: readonly Axis[];
  /**
   * The coordinates of a cell.
   * @param cell - A cell of this lattice.
   * @returns One coordinate per axis, each in [0, size).
   */
  coordinatesOf: (cell: Cell) => readonly number[];
  /**
   * The cell at some coordinates.
   * @param coordinates - One integer per axis. A wrapping axis folds an out-of-range value back into range.
   * @returns The cell, or `undefined` when a non-wrapping axis is out of range.
   */
  cellAt: (coordinates: readonly number[]) => Cell | undefined;
}

const STEPS = [-1, 0, 1] as const;

/**
 * Creates a cubic lattice. The first axis varies fastest in the cell numbering.
 * @param axes - The axes, at least one, each with a positive integer size.
 * @param neighbourhood - Which cells count as neighbours.
 * @returns The lattice. Where a wrapping axis is so short that two steps reach the same cell (size 1 or 2), the duplicate and the cell itself are dropped, so the topology invariants still hold.
 */
export function createCubicLattice(
  axes: readonly Axis[],
  neighbourhood: Neighbourhood,
): CubicLattice {
  if (axes.length === 0) {
    throw new RangeError("a lattice needs at least one axis");
  }
  for (const axis of axes) {
    if (!Number.isInteger(axis.size) || axis.size < 1) {
      throw new RangeError(`axis size must be a positive integer, received ${String(axis.size)}`);
    }
  }

  const strides: number[] = [];
  let cellCount = 1;
  for (const axis of axes) {
    strides.push(cellCount);
    cellCount *= axis.size;
  }

  function coordinatesOf(cell: Cell): readonly number[] {
    return axes.map((axis, index) => {
      const stride = strides[index];
      if (stride === undefined) {
        throw new Error("strides and axes disagree in length");
      }

      return Math.floor(cell / stride) % axis.size;
    });
  }

  function cellAt(coordinates: readonly number[]): Cell | undefined {
    if (coordinates.length !== axes.length) {
      throw new RangeError(
        `expected ${String(axes.length)} coordinates, received ${String(coordinates.length)}`,
      );
    }
    let cell = 0;
    for (const [index, axis] of axes.entries()) {
      const raw = coordinates[index];
      const stride = strides[index];
      if (raw === undefined || stride === undefined) {
        throw new Error("coordinates and axes disagree in length");
      }
      let value = raw;
      if (axis.wrap) {
        value = ((raw % axis.size) + axis.size) % axis.size;
      } else if (raw < 0 || raw >= axis.size) {
        return undefined;
      }
      cell += value * stride;
    }

    return cell;
  }

  // Each offset vector is one candidate neighbour: every combination of steps (-1, 0, 1) per axis except the all-zero one, and for a von Neumann neighbourhood only those that move along exactly one axis. Built once, since it depends only on the shape.
  const offsets: (readonly number[])[] = [];
  const combinations = powInt(STEPS.length, axes.length);
  for (let count = 0; count < combinations; count++) {
    let remainder = count;
    const offset = axes.map(() => {
      const step = STEPS[remainder % STEPS.length];
      remainder = Math.floor(remainder / STEPS.length);
      if (step === undefined) {
        throw new Error("step index out of range");
      }

      return step;
    });
    const moved = offset.filter((step) => step !== 0).length;
    if (moved > 0 && (neighbourhood === "moore" || moved === 1)) {
      offsets.push(offset);
    }
  }

  function neighboursOf(cell: Cell): readonly Cell[] {
    const origin = coordinatesOf(cell);
    const found = new Set<Cell>();
    for (const offset of offsets) {
      // The index of origin + offset, accumulated axis by axis without building a coordinate array.
      let neighbour = 0;
      let inside = true;
      for (const [axisIndex, axis] of axes.entries()) {
        const raw = (origin[axisIndex] ?? 0) + (offset[axisIndex] ?? 0);
        let value = raw;
        if (axis.wrap) {
          value = (raw + axis.size) % axis.size;
        } else if (raw < 0 || raw >= axis.size) {
          inside = false;
          break;
        }
        neighbour += value * (strides[axisIndex] ?? 0);
      }
      if (inside && neighbour !== cell) {
        found.add(neighbour);
      }
    }

    return [...found].sort((a, b) => a - b);
  }

  const topology = createTopology(
    Array.from({ length: cellCount }, (_, cell) => neighboursOf(cell)),
  );

  return {
    ...topology,
    axes,
    cellAt,
    cellContaining: (point) => cellAt(point.map((value) => Math.round(value))),
    centreOf: coordinatesOf,
    coordinatesOf,
    dimensions: axes.length,
  };
}
