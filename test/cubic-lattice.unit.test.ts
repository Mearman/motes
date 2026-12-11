import { describe, expect, it } from "vitest";
import { createCubicLattice, powInt } from "../src/core/index.ts";
import type { Axis, Neighbourhood, Topology } from "../src/core/index.ts";

/** The work is every shape times every cell, so the budget is a generous guard against a hang on a loaded machine, not a measure of speed. */
const EXHAUSTIVE_TIMEOUT_MS = 120_000;
const NEIGHBOURHOODS: readonly Neighbourhood[] = ["von-neumann", "moore"];
const SIZE_ONE = 1;
const SIZE_TWO = 2;
const SIZE_THREE = 3;
const SIZE_FOUR = 4;
const SIZE_FIVE = 5;
const SMALL_SIZES = [SIZE_ONE, SIZE_TWO, SIZE_THREE, SIZE_FOUR];
const DIMENSION_COUNTS = [SIZE_ONE, SIZE_TWO, SIZE_THREE, SIZE_FOUR];
const MAX_EXHAUSTIVE_DIMENSIONS = 3;
const HIGH_DIMENSIONS = 4;
const HIGH_SIZES = [SIZE_TWO, SIZE_THREE];

/** Every axis choice (size, wrap) from some sizes. */
function axisChoices(sizes: readonly number[]): Axis[] {
  return sizes.flatMap((size) => [
    { size, wrap: false },
    { size, wrap: true },
  ]);
}

/** Every lattice shape of `dimensions` axes drawn from the given sizes: the full cross product, so no combination is sampled away. */
function shapes(dimensions: number, sizes: readonly number[]): Axis[][] {
  let result: Axis[][] = [[]];
  for (let axis = 0; axis < dimensions; axis++) {
    result = result.flatMap((prefix) => axisChoices(sizes).map((choice) => [...prefix, choice]));
  }

  return result;
}

function allShapes(): Axis[][] {
  const lowDimensional = Array.from({ length: MAX_EXHAUSTIVE_DIMENSIONS }, (_, index) =>
    shapes(index + 1, SMALL_SIZES),
  ).flat();

  return [...lowDimensional, ...shapes(HIGH_DIMENSIONS, HIGH_SIZES)];
}

/** The topology invariants a cell or edge breaks, as readable strings; empty when it holds them all. Collected rather than asserted one by one, so checking every cell of every shape stays cheap. */
function violations(topology: Topology): string[] {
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

describe("cubic lattice invariants, for every shape up to four dimensions", () => {
  for (const neighbourhood of NEIGHBOURHOODS) {
    it(
      `holds the topology invariants and coordinate round trip (${neighbourhood})`,
      () => {
        for (const axes of allShapes()) {
          const lattice = createCubicLattice(axes, neighbourhood);
          expect(lattice.cellCount).toBe(axes.reduce((product, axis) => product * axis.size, 1));
          expect(lattice.dimensions).toBe(axes.length);
          expect(violations(lattice)).toEqual([]);
          for (let cell = 0; cell < lattice.cellCount; cell++) {
            if (lattice.cellAt(lattice.coordinatesOf(cell)) !== cell) {
              throw new Error(`coordinates of cell ${String(cell)} do not round trip`);
            }
          }
        }
      },
      EXHAUSTIVE_TIMEOUT_MS,
    );
  }
});

describe("neighbour counts", () => {
  it.each(DIMENSION_COUNTS)(
    "gives 2N face neighbours on a torus in %i dimensions",
    (dimensions) => {
      const axes = Array.from({ length: dimensions }, () => ({ size: SIZE_FIVE, wrap: true }));
      const lattice = createCubicLattice(axes, "von-neumann");
      for (let cell = 0; cell < lattice.cellCount; cell++) {
        expect(lattice.neighbours(cell)).toHaveLength(2 * dimensions);
      }
    },
  );

  it.each(DIMENSION_COUNTS)(
    "gives 3^N - 1 neighbours on a torus in %i dimensions",
    (dimensions) => {
      const axes = Array.from({ length: dimensions }, () => ({ size: SIZE_FIVE, wrap: true }));
      const lattice = createCubicLattice(axes, "moore");
      for (let cell = 0; cell < lattice.cellCount; cell++) {
        expect(lattice.neighbours(cell)).toHaveLength(powInt(SIZE_THREE, dimensions) - 1);
      }
    },
  );

  it("gives fewer neighbours at the edge of a bounded lattice", () => {
    const lattice = createCubicLattice(
      [
        { size: SIZE_FIVE, wrap: false },
        { size: SIZE_FIVE, wrap: false },
      ],
      "von-neumann",
    );
    const corner = 0;
    const edge = 1;
    const interior = SIZE_FIVE + 1;
    expect(lattice.neighbours(corner)).toHaveLength(2);
    expect(lattice.neighbours(edge)).toHaveLength(SIZE_THREE);
    expect(lattice.neighbours(interior)).toHaveLength(2 * 2);
  });

  it("wraps the last cell of a ring onto the first", () => {
    const ring = createCubicLattice([{ size: SIZE_FIVE, wrap: true }], "von-neumann");
    expect(Array.from(ring.neighbours(0))).toEqual([1, SIZE_FIVE - 1]);
    expect(Array.from(ring.neighbours(SIZE_FIVE - 1))).toEqual([0, SIZE_FIVE - 2]);
  });

  it("numbers the first axis fastest", () => {
    const grid = createCubicLattice(
      [
        { size: SIZE_THREE, wrap: false },
        { size: SIZE_TWO, wrap: false },
      ],
      "von-neumann",
    );
    expect(grid.coordinatesOf(1)).toEqual([1, 0]);
    expect(grid.coordinatesOf(SIZE_THREE)).toEqual([0, 1]);
    expect(grid.cellAt([SIZE_TWO, 1])).toBe(SIZE_FIVE);
  });
});

describe("cellAt and validation", () => {
  it("folds wrapping axes and rejects out-of-range bounded ones", () => {
    const lattice = createCubicLattice(
      [
        { size: SIZE_FOUR, wrap: true },
        { size: SIZE_FOUR, wrap: false },
      ],
      "moore",
    );
    expect(lattice.cellAt([-1, 0])).toBe(SIZE_THREE);
    expect(lattice.cellAt([SIZE_FIVE, 0])).toBe(1);
    expect(lattice.cellAt([0, -1])).toBeUndefined();
    expect(lattice.cellAt([0, SIZE_FOUR])).toBeUndefined();
  });

  it("rejects a lattice with no axes, a bad size or the wrong coordinate count", () => {
    expect(() => createCubicLattice([], "moore")).toThrow(RangeError);
    expect(() => createCubicLattice([{ size: 0, wrap: false }], "moore")).toThrow(RangeError);
    expect(() => createCubicLattice([{ size: 2.5, wrap: false }], "moore")).toThrow(RangeError);
    const lattice = createCubicLattice([{ size: SIZE_THREE, wrap: false }], "moore");
    expect(() => lattice.cellAt([0, 0])).toThrow(RangeError);
  });
});
