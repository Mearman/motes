/**
 * A cell of a topology: an integer in [0, cellCount).
 */
export type Cell = number;

/**
 * An edge of a topology: the index of one directed neighbour relation, an integer in [0, edgeCount). The edges leaving cell `c` are the contiguous range [rowStart[c], rowStart[c + 1]), so a per-edge quantity (a flux, say) is a flat typed array indexed by edge.
 */
export type Edge = number;

/**
 * The shape of a space as a set of cells and a neighbour relation, independent of how the cells are laid out. Cubic lattices of any dimension, hexagonal grids and geodesic spheres all implement it, so a model is written once against this interface.
 *
 * The relation is stored as compressed sparse rows, a flat layout that can be shared with a worker, a `SharedArrayBuffer` or a GPU buffer without conversion. Invariants every implementation must hold, and which the property tests check for each one: a cell is never its own neighbour; the targets of a row are distinct and ascending, so iteration order is deterministic; and the relation is symmetric, with `reverseEdge` mapping each edge to the edge between the same two cells in the opposite direction.
 */
export interface Topology {
  /** The number of cells. Cells are the integers [0, cellCount). */
  readonly cellCount: number;
  /** The number of directed edges, which is the length of `targets`. */
  readonly edgeCount: number;
  /** Length cellCount + 1. The edges leaving cell `c` are [rowStart[c], rowStart[c + 1]). */
  readonly rowStart: Readonly<Int32Array>;
  /** Length edgeCount. The cell an edge arrives at. */
  readonly targets: Readonly<Int32Array>;
  /** Length edgeCount. The cell an edge leaves from. */
  readonly sources: Readonly<Int32Array>;
  /** Length edgeCount. The edge from `targets[e]` back to `sources[e]`, so `reverseEdge[reverseEdge[e]] === e`. */
  readonly reverseEdge: Readonly<Int32Array>;
  /**
   * The neighbours of a cell.
   * @param cell - A cell of this topology.
   * @returns A view of the distinct neighbouring cells in ascending order, never including `cell` itself. It aliases `targets` and must not be modified.
   */
  neighbours: (cell: Cell) => Readonly<Int32Array>;
}

/**
 * A mapping between cells and points of a continuous space of the same dimension, so free motes can move through a topology that is not a plain grid.
 */
export interface Embedding {
  /** The number of coordinates of a point. */
  readonly dimensions: number;
  /**
   * The point at the centre of a cell.
   * @param cell - A cell of the space.
   * @returns One coordinate per dimension.
   */
  centreOf: (cell: Cell) => readonly number[];
  /**
   * The cell containing a point.
   * @param point - One coordinate per dimension. Wrapping dimensions fold the point back into range.
   * @returns The cell, or `undefined` when the point lies outside a bounded space.
   */
  cellContaining: (point: readonly number[]) => Cell | undefined;
}

/**
 * A topology with an embedding: everything a model needs to place, move and look up motes.
 */
export type Space = Embedding & Topology;

/**
 * Builds the compressed-row form of a topology from neighbour lists.
 * @param lists - For each cell, its neighbours. Each list must be ascending, free of repeats and of the cell itself, and the relation must be symmetric.
 * @returns The topology.
 * @throws RangeError when an invariant above does not hold.
 */
export function createTopology(lists: readonly (readonly Cell[])[]): Topology {
  const cellCount = lists.length;
  const rowStart = new Int32Array(cellCount + 1);
  for (const [cell, list] of lists.entries()) {
    rowStart[cell + 1] = (rowStart[cell] ?? 0) + list.length;
  }
  const edgeCount = rowStart[cellCount] ?? 0;
  const targets = new Int32Array(edgeCount);
  const sources = new Int32Array(edgeCount);
  for (const [cell, list] of lists.entries()) {
    let previous = -1;
    for (const [offset, target] of list.entries()) {
      if (!Number.isInteger(target) || target < 0 || target >= cellCount) {
        throw new RangeError(`cell ${String(cell)} has the invalid neighbour ${String(target)}`);
      }
      if (target === cell) {
        throw new RangeError(`cell ${String(cell)} neighbours itself`);
      }
      if (target <= previous) {
        throw new RangeError(
          `the neighbours of cell ${String(cell)} are not distinct and ascending`,
        );
      }
      previous = target;
      const edge = (rowStart[cell] ?? 0) + offset;
      targets[edge] = target;
      sources[edge] = cell;
    }
  }

  const reverseEdge = new Int32Array(edgeCount);
  for (let edge = 0; edge < edgeCount; edge++) {
    const from = sources[edge] ?? 0;
    const to = targets[edge] ?? 0;
    // Binary search the (ascending) row of `to` for `from`.
    let low = rowStart[to] ?? 0;
    let high = (rowStart[to + 1] ?? 0) - 1;
    let found = -1;
    while (low <= high) {
      const middle = Math.floor((low + high) / 2);
      const candidate = targets[middle] ?? 0;
      if (candidate === from) {
        found = middle;
        break;
      }
      if (candidate < from) {
        low = middle + 1;
      } else {
        high = middle - 1;
      }
    }
    if (found < 0) {
      throw new RangeError(
        `cell ${String(from)} lists ${String(to)} but ${String(to)} does not list it back`,
      );
    }
    reverseEdge[edge] = found;
  }

  return {
    cellCount,
    edgeCount,
    neighbours: (cell) => targets.subarray(rowStart[cell] ?? 0, rowStart[cell + 1] ?? 0),
    reverseEdge,
    rowStart,
    sources,
    targets,
  };
}
