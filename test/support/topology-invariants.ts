import type { Topology } from "../../src/core/index.ts";

/** The topology invariants a cell or edge breaks, as readable strings; empty when it holds them all. Collected rather than asserted one by one, so checking every cell of every shape stays cheap. */
export function violations(topology: Topology): string[] {
  const broken: string[] = [];
  if (topology.rowStart.length !== topology.cellCount + 1) {
    broken.push("rowStart has the wrong length");
  }
  if (
    topology.targets.length !== topology.edgeCount ||
    topology.reverseEdge.length !== topology.edgeCount
  ) {
    broken.push("edge arrays have the wrong length");
  }
  for (let cell = 0; cell < topology.cellCount; cell++) {
    const neighbours = Array.from(topology.neighbours(cell));
    const ordered = [...new Set(neighbours)].sort((a, b) => a - b);
    if (neighbours.join() !== ordered.join()) {
      broken.push(`cell ${String(cell)}: neighbours not distinct and ascending`);
    }
    if (neighbours.includes(cell)) {
      broken.push(`cell ${String(cell)}: neighbours itself`);
    }
    for (
      let edge = topology.rowStart[cell] ?? 0;
      edge < (topology.rowStart[cell + 1] ?? 0);
      edge++
    ) {
      const target = topology.targets[edge] ?? -1;
      const back = topology.reverseEdge[edge] ?? -1;
      if (topology.sources[edge] !== cell) {
        broken.push(`edge ${String(edge)}: wrong source`);
      }
      if (topology.targets[back] !== cell || topology.sources[back] !== target) {
        broken.push(
          `edge ${String(edge)}: reverse edge does not return from ${String(target)} to ${String(cell)}`,
        );
      }
      if (topology.reverseEdge[back] !== edge) {
        broken.push(`edge ${String(edge)}: reverse edge is not an involution`);
      }
    }
  }

  return broken;
}
