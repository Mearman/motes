import type { Cell, Topology } from "./topology.ts";

/**
 * The cells within a number of steps of a cell, counting steps along neighbour links: the cell itself, its neighbours, their neighbours and so on. A model uses it as a vision or interaction range that works on any topology, since it depends on the neighbour relation only.
 * @param topology - The topology.
 * @param cell - The centre cell.
 * @param rings - How many steps to reach, at least 0.
 * @returns The cells in ascending order, including `cell`.
 * @throws RangeError when `rings` is not a non-negative integer.
 */
export function cellsWithin(topology: Topology, cell: Cell, rings: number): Cell[] {
  if (!Number.isInteger(rings) || rings < 0) {
    throw new RangeError(`rings must be a non-negative integer, received ${String(rings)}`);
  }
  const reached = new Set<Cell>([cell]);
  let frontier: Cell[] = [cell];
  for (let step = 0; step < rings; step++) {
    const next: Cell[] = [];
    for (const from of frontier) {
      for (const to of topology.neighbours(from)) {
        if (!reached.has(to)) {
          reached.add(to);
          next.push(to);
        }
      }
    }
    frontier = next;
  }

  return [...reached].sort((a, b) => a - b);
}
