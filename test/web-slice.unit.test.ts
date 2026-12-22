import { describe, expect, it } from "vitest";
import {
  createCubicLattice,
  createGeodesicSphere,
  createHexLattice,
  createModelWorld,
  listModels,
} from "@mearman/motes-wasm";
import {
  axisSizes,
  defaultSlice,
  GEODESIC_MAP_WIDTH,
  normaliseView,
  readSlice,
  sliceField,
  sliceLayout,
  sliceModel,
} from "../src/web/slice.ts";
import type { ViewBounds } from "../src/web/slice.ts";
import type { ViewSelection } from "../src/web/protocol.ts";
import cases from "./fixtures/web-slice-cases.json" with { type: "json" };
import { budgetFor } from "./support/test-budget.ts";

/** A reader whose value at a cell is the cell's own number, so a slice shows which cells it picked. */
const IDENTITY = { read: (_kind: string, cell: number): number => cell };
const LAYER = { field: "value", kind: "cell" };
const LAYER_OF_LIFE = { field: "alive", kind: "cell" };
const FREQUENCY = 3;
const SMALL_MAP_WIDTH = 24;
const ROWS_COMPARED = 4;
/** What comparing one row of a map costs on an idle host in milliseconds, taken as the slowest of repeated runs there. */
const MS_PER_ROW = 5.2;
/** What drawing the first layer of one registered model over its default slice costs on an idle host in milliseconds, taken as the slowest of repeated runs there. */
const MS_PER_MODEL = 16;
/** The map's quarter and three-quarter columns are at longitudes -90 and +90 degrees. */
const QUARTERS = 4;
/** A side of the lattices a view is fitted to, and a coordinate past its last cell. */
const SIDE = 8;
const PAST_SIDE = 30;
const CUBE_AXES = 3;
const HYPERCUBE_AXES = 4;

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

  it(
    "maps a geodesic sphere to an equirectangular map with the poles at the top and bottom",
    { timeout: budgetFor(ROWS_COMPARED, MS_PER_ROW) },
    () => {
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
      expect(Array.from(readSlice(IDENTITY, layout, LAYER).values)).toEqual(
        Array.from(layout.cells),
      );
    },
  );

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

describe("slices of registered models' worlds", () => {
  const SEED = 3;

  it(
    "draws every registered model's first layer over its default slice",
    { timeout: budgetFor(listModels().length, MS_PER_MODEL) },
    () => {
      for (const model of listModels()) {
        using world = createModelWorld(model.id, {}, SEED);
        const [layer] = model.layers;
        if (layer === undefined) {
          throw new Error(`${model.id} has no layer`);
        }
        const slice = sliceModel(world, layer, defaultSlice(world));
        expect(slice.values).toHaveLength(slice.width * slice.height);
        expect(slice.width * slice.height, model.id).toBeGreaterThan(1);
      }
    },
  );

  it("cuts a model of three or four dimensions through its centre and reads each cell's value", () => {
    for (const id of ["life-cubic", "life-hypercubic"]) {
      using world = createModelWorld(id, {}, SEED);
      const sizes = axisSizes(world);
      const choice = defaultSlice(world);
      expect(choice.fixed).toEqual(sizes.map((size) => Math.floor(size / 2)));
      const layout = sliceLayout(world, choice);
      expect([layout.width, layout.height]).toEqual([sizes[0], sizes[1]]);
      const { values } = world.layerData("cell", "alive");
      expect(Array.from(readSlice(world, layout, LAYER_OF_LIFE).values)).toEqual(
        Array.from(layout.cells, (cell) => values[cell]),
      );
      const corner = [...choice.fixed];
      corner[0] = 1;
      corner[1] = 2;
      expect(layout.cells[2 * layout.width + 1]).toBe(world.cellContaining(corner));
    }
  });

  it("maps the planet's sphere through the engine and caches the map", () => {
    using world = createModelWorld("planet", {}, SEED);
    const layout = sliceLayout(world, { axes: [0, 1], fixed: [], mapWidth: SMALL_MAP_WIDTH });
    expect([layout.width, layout.height]).toEqual([SMALL_MAP_WIDTH, SMALL_MAP_WIDTH / 2]);
    expect(new Set(layout.cells).size).toBeGreaterThan(1);
    expect(sliceLayout(world, { axes: [0, 1], fixed: [], mapWidth: SMALL_MAP_WIDTH }).cells).toBe(
      layout.cells,
    );
  });

  it("shows a network as a strip of its cells", () => {
    using world = createModelWorld("virus", {}, SEED);
    const layout = sliceLayout(world, defaultSlice(world));
    expect(layout.height).toBe(1);
    expect(Array.from(layout.cells)).toEqual(
      Array.from({ length: world.space().cellCount }, (_, cell) => cell),
    );
  });

  it("shows a free kind as the mean over the motes in each cell and nothing where there are none", () => {
    using world = createModelWorld("flocking", {}, SEED);
    const [layer] = world.layers;
    if (layer === undefined) {
      throw new Error("flocking has no layer");
    }
    const { dimensions } = world.space();
    const data = world.layerData(layer.kind, layer.field);
    expect(data.anchored).toBe(false);
    const sums = new Map<number, number[]>();
    for (const [index, value] of data.values.entries()) {
      const cell = world.cellContaining(
        Array.from(data.positions.subarray(index * dimensions, (index + 1) * dimensions)),
      );
      if (cell !== undefined) {
        sums.set(cell, [...(sums.get(cell) ?? []), value]);
      }
    }
    const slice = sliceModel(world, layer, defaultSlice(world));
    for (const [pixel, cell] of slice.cells.entries()) {
      const inCell = sums.get(cell);
      const expected =
        inCell === undefined ? Number.NaN : inCell.reduce((a, b) => a + b, 0) / inCell.length;
      expect(slice.values[pixel]).toBe(expected);
    }
  });
});

describe("fitting a view to the lattice it is shown on", () => {
  const plane: ViewSelection = { axes: [0, 1], cells: true, fixed: [], hiddenAgents: [], layer: 0 };
  /** A system of one layer, no agent layers and no topopolis, on a lattice of these sizes. */
  const bounds = (sizes: readonly number[]): ViewBounds => ({
    agentLayers: 0,
    axisSizes: sizes,
    layers: 1,
    segments: undefined,
  });

  it("clamps the axes, fills the fixed coordinates with the middle and drops what the model lacks", () => {
    expect(
      normaliseView(
        {
          axes: [1, 1],
          cells: false,
          fixed: [],
          hiddenAgents: [0, 1, PAST_SIDE],
          layer: PAST_SIDE,
        },
        {
          agentLayers: 2,
          axisSizes: Array.from({ length: CUBE_AXES }, () => SIDE),
          layers: 1,
          segments: undefined,
        },
      ),
    ).toEqual({
      axes: [1, 2],
      cells: false,
      fixed: [SIDE / 2, SIDE / 2, SIDE / 2],
      hiddenAgents: [0, 1],
      layer: 0,
    });
    expect(
      normaliseView({ ...plane, axes: [PAST_SIDE, 0], fixed: [PAST_SIDE] }, bounds([SIDE, SIDE]))
        .fixed,
    ).toEqual([SIDE - 1, SIDE / 2]);
  });

  // A parameter such as a model's number of dimensions rebuilds the system with other axes while the viewer still holds the view of the last build, so every fitted view must slice the new lattice.
  const rebuilds: readonly (readonly [number, number])[] = [
    [1, 2],
    [2, CUBE_AXES],
    [CUBE_AXES, HYPERCUBE_AXES],
    [HYPERCUBE_AXES, CUBE_AXES],
    [CUBE_AXES, 2],
    [2, 1],
  ];
  for (const [before, after] of rebuilds) {
    it(`fits the view of a lattice of ${String(before)} axes to one of ${String(after)} so it slices`, () => {
      const held = defaultSlice(lattice(Array.from({ length: before }, () => SIDE)));
      const space = lattice(Array.from({ length: after }, () => SIDE));
      const fitted = normaliseView({ ...plane, ...held }, bounds(axisSizes(space)));
      expect(fitted.fixed).toHaveLength(after);
      expect(() => sliceLayout(space, { axes: fitted.axes, fixed: fitted.fixed })).not.toThrow();
    });
  }

  it("moves a held coordinate of an axis that shrank back into it", () => {
    const space = lattice([SIDE, SIDE, SIDE / 2]);
    const fitted = normaliseView({ ...plane, fixed: [0, 0, SIDE - 1] }, bounds(axisSizes(space)));
    expect(fitted.fixed).toEqual([0, 0, SIDE / 2 - 1]);
    expect(() => sliceLayout(space, { axes: fitted.axes, fixed: fitted.fixed })).not.toThrow();
  });

  it("clamps a topopolis segment into the segments there are, and keeps the segment a model without them is given", () => {
    const named = { ...plane, segment: PAST_SIDE };
    expect(normaliseView(named, { ...bounds([]), segments: SIDE }).segment).toBe(SIDE - 1);
    expect(normaliseView(named, bounds([])).segment).toBe(PAST_SIDE);
  });
});
