import { describe, expect, it } from "vitest";
import { createHexLattice } from "../src/core/index.ts";
import type { HexLatticeOptions } from "../src/core/index.ts";
import { violations } from "./support/topology-invariants.ts";

const SIZES = [1, 2, 3, 4, 5];
const BIG = 8;
const SIX = 6;
const NUDGE = 0.2;
const SQRT_THREE = Math.sqrt(3);
const ROW_SPACING = 1.5;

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
    const interior = lattice.cellAt(3, 3) ?? -1;
    expect(lattice.neighbours(interior)).toHaveLength(SIX);
    expect(lattice.neighbours(0)).toHaveLength(2);
    expect(lattice.neighbours(lattice.cellAt(BIG - 1, 0) ?? -1)).toHaveLength(3);
  });

  it("matches a hand-checked bounded 3 by 3 grid", () => {
    const lattice = createHexLattice({ columns: 3, rows: 3, wrapQ: false, wrapR: false });
    const lists = Array.from({ length: lattice.cellCount }, (_, cell) =>
      Array.from(lattice.neighbours(cell)),
    );
    expect(lists).toEqual([
      [1, 3],
      [0, 2, 3, 4],
      [1, 4, 5],
      [0, 1, 4, 6],
      [1, 2, 3, 5, 6, 7],
      [2, 4, 7, 8],
      [3, 4, 7],
      [4, 5, 6, 8],
      [5, 7],
    ]);
  });

  it("matches a hand-checked wrapped 3 by 3 torus for its first cell", () => {
    const lattice = createHexLattice({ columns: 3, rows: 3, wrapQ: true, wrapR: true });
    expect(Array.from(lattice.neighbours(0))).toEqual([1, 2, 3, 5, 6, 7]);
  });
});

describe("hex lattice embedding", () => {
  it("places centres on a pointy-top grid of circumradius one", () => {
    const lattice = createHexLattice({ columns: 3, rows: 3, wrapQ: false, wrapR: false });
    expect(lattice.centreOf(0)).toEqual([0, 0]);
    const [x = 0, y = 0] = lattice.centreOf(lattice.cellAt(1, 2) ?? -1);
    expect(x).toBeCloseTo(SQRT_THREE * 2, 12);
    expect(y).toBeCloseTo(ROW_SPACING * 2, 12);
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
    for (let x = margin * step; x < SQRT_THREE * BIG; x += step) {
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
    expect(bounded.cellContaining([cx - SQRT_THREE, cy])).toBeUndefined();
    expect(bounded.cellContaining([cx, cy - ROW_SPACING])).toBeUndefined();
    expect(bounded.cellContaining([cx + SQRT_THREE * 3, cy])).toBeUndefined();

    const torus = createHexLattice({ columns: 3, rows: 3, wrapQ: true, wrapR: true });
    expect(torus.cellContaining([cx - SQRT_THREE, cy])).toBe(2);
    expect(torus.cellContaining([cx - SQRT_THREE * ROW_SPACING, cy - ROW_SPACING * 3])).toBe(0);
    expect(torus.cellContaining([cx + SQRT_THREE * 2, cy + ROW_SPACING * 4])).toBe(3);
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
