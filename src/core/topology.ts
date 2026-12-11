/**
 * A cell of a topology: an integer in [0, cellCount).
 */
export type Cell = number;

/**
 * The shape of a space as a set of cells and a neighbour relation, independent of how the cells are laid out. Cubic lattices of any dimension, hexagonal grids and geodesic spheres all implement it, so a model is written once against this interface.
 *
 * Invariants every implementation must hold, and which the property tests check for each one: a cell is never its own neighbour; a cell's neighbours are distinct and listed in ascending order, so iteration order is deterministic; and the relation is symmetric (a is a neighbour of b exactly when b is a neighbour of a).
 */
export interface Topology {
  /** The number of cells. Cells are the integers [0, cellCount). */
  readonly cellCount: number;
  /**
   * The neighbours of a cell.
   * @param cell - A cell of this topology.
   * @returns The distinct neighbouring cells in ascending order, never including `cell` itself.
   */
  neighbours: (cell: Cell) => readonly Cell[];
}
