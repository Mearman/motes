import { describe, expect, it } from "vitest";
import {
  createCubicLattice,
  createRng,
  createTopology,
  settleTransfers,
} from "../src/core/index.ts";
import type { Cell } from "../src/core/index.ts";
import cases from "./fixtures/topology-cases.json" with { type: "json" };

/** Hand-checked layouts of a three-cell path, and points of a ring of `RING_SIZE` used for the position lookups: inside a cell, and just before the start of an unwrapped axis. */
const {
  pathReverseEdge: PATH_REVERSE_EDGE,
  pathRowStart: PATH_ROW_START,
  pointBeforeStart: POINT_BEFORE_START,
  pointInside: POINT_INSIDE,
} = cases;

const RING_SIZE = 6;
const SEED = 424_242;
const FLUX_TRIALS = 50;
const FLUX_UNITS = 1000;
const QUANTUM_BITS = 10;
const QUANTUM = 2 ** -QUANTUM_BITS;
const OVERSHOOT = 0.2;
const OUT_OF_RANGE_CELL = 5;

describe("createTopology", () => {
  it("lays out a path as compressed rows with reverse edges", () => {
    const topology = createTopology([[1], [0, 2], [1]]);
    expect(Array.from(topology.rowStart)).toEqual(PATH_ROW_START);
    expect(Array.from(topology.targets)).toEqual([1, 0, 2, 1]);
    expect(Array.from(topology.sources)).toEqual([0, 1, 1, 2]);
    expect(Array.from(topology.reverseEdge)).toEqual(PATH_REVERSE_EDGE);
    expect(topology.edgeCount).toBe(PATH_REVERSE_EDGE.length);
    expect(Array.from(topology.neighbours(1))).toEqual([0, 2]);
  });

  it("returns neighbour views that alias the shared target buffer", () => {
    const topology = createTopology([[1], [0]]);
    expect(topology.neighbours(0).buffer).toBe(topology.targets.buffer);
  });

  it("rejects a relation that is not symmetric, self-linked, unordered or out of range", () => {
    expect(() => createTopology([[1], []])).toThrow(RangeError);
    expect(() => createTopology([[0]])).toThrow(RangeError);
    expect(() => createTopology([[2, 1], [0], [0]])).toThrow(RangeError);
    expect(() => createTopology([[1, 1], [0]])).toThrow(RangeError);
    expect(() => createTopology([[OUT_OF_RANGE_CELL]])).toThrow(RangeError);
  });
});

describe("flux on edges", () => {
  it("conserves a quantity when each edge's flux is applied to its source and its reverse to its target", () => {
    const lattice = createCubicLattice(
      [
        { size: RING_SIZE, wrap: true },
        { size: RING_SIZE, wrap: false },
      ],
      "moore",
    );
    const rng = createRng(SEED);
    for (let trial = 0; trial < FLUX_TRIALS; trial++) {
      const balances = Float64Array.from(
        { length: lattice.cellCount },
        () => rng.nextInt(FLUX_UNITS) * QUANTUM,
      );
      // One antisymmetric flux per undirected edge: what leaves one end arrives at the other.
      const flux = new Float64Array(lattice.edgeCount);
      for (let edge = 0; edge < lattice.edgeCount; edge++) {
        const back = lattice.reverseEdge[edge] ?? edge;
        if (edge < back) {
          const amount = rng.nextInt(FLUX_UNITS) * QUANTUM;
          flux[edge] = amount;
          flux[back] = -amount;
        }
      }
      const after = Float64Array.from(balances);
      for (let edge = 0; edge < lattice.edgeCount; edge++) {
        const cell: Cell = lattice.sources[edge] ?? 0;
        after[cell] = (after[cell] ?? 0) - (flux[edge] ?? 0);
      }
      expect(after.reduce((sum, value) => sum + value, 0)).toBe(
        balances.reduce((sum, value) => sum + value, 0),
      );
    }
  });

  it("feeds the same edges to settleTransfers", () => {
    const lattice = createCubicLattice([{ size: RING_SIZE, wrap: true }], "von-neumann");
    const balances = new Float64Array(lattice.cellCount).fill(1);
    const transfers = Array.from(lattice.sources, (from, edge) => ({
      amount: 0.5,
      from,
      to: lattice.targets[edge] ?? from,
    }));
    const change = settleTransfers(balances, transfers);
    expect(change.reduce((sum, value) => sum + value, 0)).toBe(0);
  });
});

describe("embedding", () => {
  it("maps cells to centres and points to the nearest cell", () => {
    const lattice = createCubicLattice(
      [
        { size: RING_SIZE, wrap: true },
        { size: RING_SIZE, wrap: false },
      ],
      "moore",
    );
    expect(lattice.centreOf(RING_SIZE + 2)).toEqual([2, 1]);
    expect(lattice.cellContaining(POINT_INSIDE)).toBe(RING_SIZE + 2);
    expect(lattice.cellContaining(POINT_BEFORE_START)).toBe(0);
    expect(lattice.cellContaining([RING_SIZE + OVERSHOOT, 0])).toBe(0);
    expect(lattice.cellContaining([0, RING_SIZE])).toBeUndefined();
  });
});
