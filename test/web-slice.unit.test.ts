import { describe, expect, it } from "vitest";
import { createCubicLattice, createGeodesicSphere, createHexLattice } from "../src/core/index.ts";
import {
  axisSizes,
  defaultSlice,
  GEODESIC_MAP_WIDTH,
  readSlice,
  sliceField,
  sliceLayout,
} from "../src/web/slice.ts";
import cases from "./fixtures/web-slice-cases.json" with { type: "json" };

/** A reader whose value at a cell is the cell's own number, so a slice shows which cells it picked. */
const IDENTITY = { read: (_kind: string, cell: number): number => cell };
const LAYER = { field: "value", kind: "cell" };
const FREQUENCY = 3;
const SMALL_MAP_WIDTH = 24;
const ROWS_COMPARED = 4;
/** The map's quarter and three-quarter columns are at longitudes -90 and +90 degrees. */
const QUARTERS = 4;

function lattice(sizes: readonly number[]): ReturnType<typeof createCubicLattice> {
  return createCubicLattice(
    sizes.map((size) => ({ size, wrap: false })),
    "von-neumann",
  );
}

describe("slices of cubic lattices", () => {
  for (const item of cases.cubic) {
    it(`shows ${item.name}`, () => {
      const space = lattice(item.sizes);
      const slice = sliceField(IDENTITY, space, LAYER, {
        axes: [item.axes[0] ?? 0, item.axes[1] ?? 1],
        fixed: item.fixed,
      });
      expect([slice.width, slice.height]).toEqual([item.width, item.height]);
      expect(Array.from(slice.values)).toEqual(item.values);
    });
  }

  it("shows a one-dimensional lattice as a strip", () => {
    const slice = sliceField(
      IDENTITY,
      lattice([cases.strip.size]),
      LAYER,
      defaultSlice(lattice([cases.strip.size])),
    );
    expect([slice.width, slice.height]).toEqual([cases.strip.width, cases.strip.height]);
    expect(Array.from(slice.values)).toEqual(cases.strip.values);
  });

  it("shows every cell of a plane exactly once", () => {
    const space = lattice(cases.cubic[0]?.sizes ?? []);
    const { cells } = sliceLayout(space, defaultSlice(space));
    expect(Array.from(cells).toSorted((a, b) => a - b)).toEqual(
      Array.from({ length: space.cellCount }, (_, cell) => cell),
    );
  });

  for (const item of cases.rejected) {
    it(`rejects ${item.name}`, () => {
      expect(() =>
        sliceLayout(lattice(item.sizes), {
          axes: [item.axes[0] ?? 0, item.axes[1] ?? 1],
          fixed: item.fixed,
        }),
      ).toThrow(RangeError);
    });
  }

  it("lists the axis sizes of a lattice and none for other spaces", () => {
    const sizes = cases.cubic[2]?.sizes ?? [];
    expect(axisSizes(lattice(sizes))).toEqual(sizes);
    expect(axisSizes(createGeodesicSphere({ frequency: FREQUENCY }))).toEqual([]);
  });

  it("cuts through the middle of the other axes by default", () => {
    const space = lattice([
      cases.cubic[2]?.sizes[0] ?? 1,
      cases.cubic[2]?.sizes[1] ?? 1,
      cases.cubic[2]?.sizes[2] ?? 1,
    ]);
    expect(defaultSlice(space).fixed).toEqual(space.axes.map((axis) => Math.floor(axis.size / 2)));
  });
});

describe("slices of other spaces", () => {
  it("shows a hexagonal lattice as its axial grid", () => {
    const space = createHexLattice({
      columns: cases.hex.columns,
      rows: cases.hex.rows,
      wrapQ: false,
      wrapR: false,
    });
    const slice = sliceField(IDENTITY, space, LAYER, defaultSlice(space));
    expect([slice.width, slice.height]).toEqual([cases.hex.columns, cases.hex.rows]);
    expect(Array.from(slice.values)).toEqual(cases.hex.values);
  });

  it("maps a geodesic sphere to an equirectangular map with the poles at the top and bottom", () => {
    const space = createGeodesicSphere({ frequency: FREQUENCY });
    const choice = { axes: [0, 1] as const, fixed: [], mapWidth: SMALL_MAP_WIDTH };
    const layout = sliceLayout(space, choice);
    expect([layout.width, layout.height]).toEqual([SMALL_MAP_WIDTH, SMALL_MAP_WIDTH / 2]);
    const heightOf = (cell: number): number => space.centreOf(cell)[2] ?? 0;
    const meanHeight = (row: number): number => {
      let sum = 0;
      for (let x = 0; x < layout.width; x++) {
        sum += heightOf(layout.cells[row * layout.width + x] ?? 0);
      }

      return sum / layout.width;
    };
    for (let row = 0; row < ROWS_COMPARED; row++) {
      expect(meanHeight(row)).toBeGreaterThan(meanHeight(layout.height - 1 - row));
    }
    expect(heightOf(layout.cells[0] ?? 0)).toBeGreaterThan(0);
    expect(Array.from(readSlice(IDENTITY, layout, LAYER).values)).toEqual(Array.from(layout.cells));
  });

  it("places longitude left to right and reuses the cached map", () => {
    const space = createGeodesicSphere({ frequency: FREQUENCY });
    const first = sliceLayout(space, { axes: [0, 1], fixed: [] });
    expect(first.width).toBe(GEODESIC_MAP_WIDTH);
    expect(sliceLayout(space, { axes: [0, 1], fixed: [] }).cells).toBe(first.cells);
    const middle = Math.floor(first.height / 2) * first.width;
    const yOf = (column: number): number =>
      space.centreOf(first.cells[middle + column] ?? 0)[1] ?? 0;
    const west = yOf(Math.floor(first.width / QUARTERS));
    const east = yOf(Math.floor((first.width * (QUARTERS - 1)) / QUARTERS));
    expect(west).toBeLessThan(east);
  });
});
