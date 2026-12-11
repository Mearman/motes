import { describe, expect, it } from "vitest";
import { createHexLattice } from "../src/core/index.ts";
import type { HexLatticeOptions } from "../src/core/index.ts";
import cases from "./fixtures/hex-lattice-cases.json" with { type: "json" };
import { violations } from "./support/topology-invariants.ts";

const MAX_SIZE = 5;
const SIZES = Array.from({ length: MAX_SIZE }, (_, index) => index + 1);
const BIG = 8;
const SIX = 6;
const NUDGE = 0.2;
/** The width of a pointy-top hexagon of circumradius one is the square root of this, so adjacent centres in a row are that far apart. */
const COLUMN_SPACING_SQUARED = 3;
const COLUMN_SPACING = Math.sqrt(COLUMN_SPACING_SQUARED);
const ROW_SPACING = 1.5;
/** The side of the hand-checked grids, and an interior cell of a bounded grid of `BIG`. */
const SMALL_GRID = 3;
const INTERIOR = 3;
/** The neighbours of the far corner of the bounded grid. */
const FAR_CORNER_NEIGHBOURS = 3;
/** The cell the second torus lookup lands on after wrapping. */
const WRAPPED_TARGET_CELL = 3;
/** The decimal places the computed centres must match to. */
const CENTRE_DIGITS = 12;

function allOptions(): HexLatticeOptions[] {
  const flags = [false, true];
  const result: HexLatticeOptions[] = [];
  for (const columns of SIZES) {
    for (const rows of SIZES) {
      for (const wrapQ of flags) {
        for (const wrapR of flags) {
          result.push({ columns, rows, wrapQ, wrapR });
        }
      }
    }
  }

  return result;
}

describe("hex lattice invariants", () => {
  it("holds the topology invariants and the coordinate round trip for every shape", () => {
    const broken: string[] = [];
    for (const options of allOptions()) {
      const label = JSON.stringify(options);
      const lattice = createHexLattice(options);
      if (lattice.cellCount !== options.columns * options.rows) {
        broken.push(`${label}: wrong cell count`);
      }
      for (const message of violations(lattice)) {
        broken.push(`${label}: ${message}`);
      }
      for (let cell = 0; cell < lattice.cellCount; cell++) {
        const [q, r] = lattice.coordinatesOf(cell);
        if (lattice.cellAt(q, r) !== cell) {
          broken.push(`${label}: cell ${String(cell)} does not round trip`);
        }
        if (lattice.cellContaining(lattice.centreOf(cell)) !== cell) {
          broken.push(`${label}: centre of ${String(cell)} is not in it`);
        }
      }
    }
    expect(broken).toEqual([]);
  });
});

describe("hex lattice neighbours", () => {
  it("gives every cell of a big torus six neighbours", () => {
    const lattice = createHexLattice({ columns: BIG, rows: BIG, wrapQ: true, wrapR: true });
    const wrong: number[] = [];
    for (let cell = 0; cell < lattice.cellCount; cell++) {
      if (lattice.neighbours(cell).length !== SIX) {
        wrong.push(cell);
      }
    }
    expect(wrong).toEqual([]);
  });

  it("gives interior cells of a bounded grid six neighbours and corners fewer", () => {
    const lattice = createHexLattice({ columns: BIG, rows: BIG, wrapQ: false, wrapR: false });
    const interior = lattice.cellAt(INTERIOR, INTERIOR) ?? -1;
    expect(lattice.neighbours(interior)).toHaveLength(SIX);
    expect(lattice.neighbours(0)).toHaveLength(2);
    expect(lattice.neighbours(lattice.cellAt(BIG - 1, 0) ?? -1)).toHaveLength(
      FAR_CORNER_NEIGHBOURS,
    );
  });

  it("matches a hand-checked bounded 3 by 3 grid", () => {
    const lattice = createHexLattice({ columns: 3, rows: 3, wrapQ: false, wrapR: false });
    const lists = Array.from({ length: lattice.cellCount }, (_, cell) =>
      Array.from(lattice.neighbours(cell)),
    );
    expect(lists).toEqual(cases.boundedNeighbours);
  });

  it("matches a hand-checked wrapped 3 by 3 torus for its first cell", () => {
    const lattice = createHexLattice({ columns: 3, rows: 3, wrapQ: true, wrapR: true });
    expect(Array.from(lattice.neighbours(0))).toEqual(cases.torusFirstNeighbours);
  });
});

describe("hex lattice embedding", () => {
  it("places centres on a pointy-top grid of circumradius one", () => {
    const lattice = createHexLattice({ columns: 3, rows: 3, wrapQ: false, wrapR: false });
    expect(lattice.centreOf(0)).toEqual([0, 0]);
    const [x = 0, y = 0] = lattice.centreOf(lattice.cellAt(1, 2) ?? -1);
    expect(x).toBeCloseTo(COLUMN_SPACING * 2, CENTRE_DIGITS);
    expect(y).toBeCloseTo(ROW_SPACING * 2, CENTRE_DIGITS);
  });

  it("maps a point nudged off a centre back to that cell", () => {
    const lattice = createHexLattice({ columns: 5, rows: 5, wrapQ: false, wrapR: false });
    const wrong: number[] = [];
    for (let cell = 0; cell < lattice.cellCount; cell++) {
      const [x = 0, y = 0] = lattice.centreOf(cell);
      for (const [dx, dy] of [
        [NUDGE, 0],
        [-NUDGE, 0],
        [0, NUDGE],
        [0, -NUDGE],
      ] as const) {
        if (lattice.cellContaining([x + dx, y + dy]) !== cell) {
          wrong.push(cell);
        }
      }
    }
    expect(wrong).toEqual([]);
  });

  it("agrees with the nearest centre for points across the interior", () => {
    const lattice = createHexLattice({ columns: BIG, rows: BIG, wrapQ: false, wrapR: false });
    const step = 0.173;
    const margin = 4;
    const wrong: string[] = [];
    for (let x = margin * step; x < COLUMN_SPACING * BIG; x += step) {
      for (let y = margin * step; y < ROW_SPACING * (BIG - 1); y += step) {
        let nearest = -1;
        let best = Infinity;
        for (let cell = 0; cell < lattice.cellCount; cell++) {
          const [cx = 0, cy = 0] = lattice.centreOf(cell);
          const distance = (cx - x) * (cx - x) + (cy - y) * (cy - y);
          if (distance < best) {
            best = distance;
            nearest = cell;
          }
        }
        // A point whose hexagon lies off the parallelogram has no cell, so only points that have one are compared.
        const found = lattice.cellContaining([x, y]);
        if (found !== undefined && found !== nearest) {
          wrong.push(`${String(x)},${String(y)}`);
        }
      }
    }
    expect(wrong).toEqual([]);
  });

  it("returns undefined outside a bounded axis and folds on a wrapped one", () => {
    const bounded = createHexLattice({ columns: 3, rows: 3, wrapQ: false, wrapR: false });
    const [cx = 0, cy = 0] = bounded.centreOf(0);
    expect(bounded.cellContaining([cx - COLUMN_SPACING, cy])).toBeUndefined();
    expect(bounded.cellContaining([cx, cy - ROW_SPACING])).toBeUndefined();
    expect(bounded.cellContaining([cx + COLUMN_SPACING * SMALL_GRID, cy])).toBeUndefined();

    const torus = createHexLattice({ columns: 3, rows: 3, wrapQ: true, wrapR: true });
    expect(torus.cellContaining([cx - COLUMN_SPACING, cy])).toBe(2);
    expect(
      torus.cellContaining([cx - COLUMN_SPACING * ROW_SPACING, cy - ROW_SPACING * SMALL_GRID]),
    ).toBe(0);
    expect(
      torus.cellContaining([cx + COLUMN_SPACING * 2, cy + ROW_SPACING * (SMALL_GRID + 1)]),
    ).toBe(WRAPPED_TARGET_CELL);
  });

  it("rejects bad sizes and the wrong point length", () => {
    expect(() => createHexLattice({ columns: 0, rows: 1, wrapQ: false, wrapR: false })).toThrow(
      RangeError,
    );
    expect(() => createHexLattice({ columns: 1, rows: 1.5, wrapQ: false, wrapR: false })).toThrow(
      RangeError,
    );
    const lattice = createHexLattice({ columns: 2, rows: 2, wrapQ: false, wrapR: false });
    expect(() => lattice.cellContaining([0, 0, 0])).toThrow(RangeError);
  });
});
