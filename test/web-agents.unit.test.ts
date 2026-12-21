import { describe, expect, it } from "vitest";
import { createModelWorld, listModels } from "@mearman/motes-wasm";
import type { AgentData, AgentLayerSpec } from "@mearman/motes-wasm";
import {
  agentProjection,
  MARK_COLOUR_LEVELS,
  pixelsOfCells,
  projectAgents,
} from "../src/web/agents.ts";
import type { AgentProjection } from "../src/web/agents.ts";
import { paletteColour } from "../src/web/palettes.ts";
import { sliceLayout } from "../src/web/slice.ts";
import { budgetFor } from "./support/test-budget.ts";

const SIDE = 4;
const DEPTH = 3;
const HALF = 0.5;
const NEAR_EDGE = 3.7;
const QUARTER_CELL = 1.25;
const HALF_CELL_UP = 2.5;
/** Points of a three-dimensional lattice and the coordinate each has along the cut axis: on it, inside the half cell, at its upper edge (which rounds up, out of the cut) and just below its lower edge. */
const INSIDE = 1.4;
const UPPER_EDGE = 1.5;
const BELOW = 0.49;
const DEPTHS = [1, INSIDE, UPPER_EDGE, BELOW];
const SMALLEST = 10;
const LARGEST = 20;
const MIDDLE = 15;
const SIZES = [SMALLEST, LARGEST, MIDDLE];
/** A 3-4-5 heading, at rest, and due left. */
const HEADING_X = 3;
const HEADING_Y = 4;
const LEFT = -2;
const HEADINGS = [HEADING_X, HEADING_Y, 0, 0, LEFT, 0];
const PYTHAGOREAN = 5;
const CLOSE = 5;
const BITS = 8;
const BYTE = 0xff;
/** The categorical palette's classes. */
const CLASSES = 8;
const MAP_WIDTH = 8;
const MAP_HEIGHT = 4;
const QUARTER = 4;

/** A layer of one class without size or heading. */
const DOTS: AgentLayerSpec = { colour: { by: "class", class: 1 }, kind: "dot", label: "Dots" };

/**
 * A wrapping cubic lattice's cell at a point, as the engine finds it: each coordinate rounded half up and folded into its axis.
 * @param sizes - The cells along each axis.
 * @returns The lookup.
 */
function wrappingLattice(sizes: readonly number[]): (point: readonly number[]) => number {
  return (point) => {
    let cell = 0;
    let stride = 1;
    for (const [axis, size] of sizes.entries()) {
      const coordinate = point[axis];
      if (coordinate === undefined) {
        throw new RangeError("short point");
      }
      cell += (((Math.round(coordinate) % size) + size) % size) * stride;
      stride *= size;
    }

    return cell;
  };
}

/**
 * A projection onto the plane of axes 0 and 1 of a wrapping lattice, cut at `cut` along the third axis when there is one.
 * @param sizes - The cells along each axis.
 * @param cut - The coordinate of the cut along axis 2.
 * @returns The projection.
 */
function latticeProjection(sizes: readonly number[], cut: number): AgentProjection {
  const cellContaining = wrappingLattice(sizes);
  const [width, height] = sizes;
  if (width === undefined || height === undefined) {
    throw new RangeError("a plane needs two axes");
  }
  const cells = new Int32Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      cells[y * width + x] = cellContaining(sizes.length > 2 ? [x, y, cut] : [x, y]);
    }
  }
  const layout = { cells, height, width };
  const cellCount = sizes.reduce((product, size) => product * size, 1);

  return {
    cellContaining,
    dimensions: sizes.length,
    layout,
    pixelOf: pixelsOfCells(layout, cellCount),
    plane: { across: 0, down: 1, kind: "lattice" },
  };
}

/** The colour, size and heading of each mote of a test's agents, each optional. */
interface Fields {
  readonly colour: readonly number[];
  readonly size: readonly number[];
  readonly heading: readonly number[];
}

/** No fields: a layer of one class, one size, without a heading. */
const NONE: Fields = { colour: [], heading: [], size: [] };

/**
 * Agent data from two-dimensional positions and the fields a layer reads.
 * @param positions - The positions, flattened.
 * @param fields - The colour, size and heading of each mote, empty for those the layer does not read.
 * @returns The data.
 */
function agents(positions: readonly number[], fields: Fields): AgentData {
  return {
    colour: Float64Array.from(fields.colour),
    heading: Float64Array.from(fields.heading),
    positions: Float64Array.from(positions),
    size: Float64Array.from(fields.size),
    slots: Uint32Array.from({ length: positions.length / 2 }, (_, index) => index),
  };
}

/**
 * The colour of a mark.
 * @param colours - The marks' colours.
 * @param index - The mark.
 * @returns Its red, green and blue bytes.
 */
function rgbAt(colours: Uint32Array, index: number): number[] {
  const colour = colours[index];
  if (colour === undefined) {
    throw new RangeError(`no mark ${String(index)}`);
  }

  return [(colour >> (BITS * 2)) & BYTE, (colour >> BITS) & BYTE, colour & BYTE];
}

describe("projecting agents onto a lattice slice", () => {
  it("puts a mote at its cell's pixel, offset as far as it is from the cell's centre", () => {
    const marks = projectAgents(
      agents([1, 2, QUARTER_CELL, HALF_CELL_UP], NONE),
      DOTS,
      latticeProjection([SIDE, SIDE], 0),
    );
    expect(Array.from(marks.x)).toEqual([1 + HALF, QUARTER_CELL + HALF]);
    // 2.5 rounds up to cell 3, so the mote sits at the top edge of that cell.
    expect(Array.from(marks.y)).toEqual([2 + HALF, Math.round(HALF_CELL_UP)]);
    expect(marks.total).toBe(2);
  });

  it("draws a mote across a wrapping edge in the cell it is in", () => {
    const marks = projectAgents(
      agents([NEAR_EDGE, 0], NONE),
      DOTS,
      latticeProjection([SIDE, SIDE], 0),
    );
    // 3.7 rounds to 4, which wraps to column 0: the mote is drawn at the left edge, not past the right one.
    expect(marks.x[0]).toBeCloseTo(NEAR_EDGE - SIDE + HALF, CLOSE);
  });

  it("shows only motes within half a cell of the cut of a three-dimensional lattice", () => {
    const projection = latticeProjection([SIDE, SIDE, DEPTH], 1);
    const data: AgentData = {
      colour: new Float64Array(0),
      heading: new Float64Array(0),
      positions: Float64Array.from(DEPTHS.flatMap((depth, index) => [index, index, depth])),
      size: new Float64Array(0),
      slots: Uint32Array.from(DEPTHS, (_, index) => index),
    };
    const marks = projectAgents(data, DOTS, projection);
    expect(Array.from(marks.x)).toEqual([HALF, 1 + HALF]);
    expect(marks.total).toBe(DEPTHS.length);
  });

  it("colours a class, a categorical field and a ranged field as the palettes do", () => {
    const projection = latticeProjection([SIDE, SIDE], 0);
    const two = agents([0, 0, 1, 1], { ...NONE, colour: [0, 1] });
    const classes = projectAgents(two, DOTS, projection);
    expect(rgbAt(classes.colour, 0)).toEqual([
      ...paletteColour("categorical", (1 + HALF) / CLASSES),
    ]);
    const categorical = projectAgents(
      two,
      { ...DOTS, colour: { by: "field", field: "c", palette: "categorical", range: [0, 1] } },
      projection,
    );
    expect(rgbAt(categorical.colour, 1)).toEqual([
      ...paletteColour("categorical", (1 + HALF) / CLASSES),
    ]);
    const ranged = projectAgents(
      agents([0, 0, 1, 1], { ...NONE, colour: [0, 2] }),
      { ...DOTS, colour: { by: "field", field: "c", palette: "sequential", range: [0, QUARTER] } },
      projection,
    );
    expect(rgbAt(ranged.colour, 1)).toEqual([
      ...paletteColour("sequential", Math.round(HALF * MARK_COLOUR_LEVELS) / MARK_COLOUR_LEVELS),
    ]);
  });

  it("fits a fitted size range to the shown motes and points a heading along the drawn axes", () => {
    const projection = latticeProjection([SIDE, SIDE], 0);
    const spec: AgentLayerSpec = {
      ...DOTS,
      heading: ["vx", "vy"],
      size: { field: "s", range: "auto" },
    };
    const marks = projectAgents(
      agents([0, 0, 1, 1, 2, 2], { ...NONE, heading: HEADINGS, size: SIZES }),
      spec,
      projection,
    );
    expect(Array.from(marks.size)).toEqual([0, 1, HALF]);
    expect(Array.from(marks.dx)).toEqual([expect.closeTo(HEADING_X / PYTHAGOREAN), 0, -1]);
    expect(Array.from(marks.dy)).toEqual([expect.closeTo(HEADING_Y / PYTHAGOREAN), 0, 0]);
  });
});

describe("projecting agents onto a sphere's map", () => {
  it("places a mote at its longitude and latitude and points east as right", () => {
    const projection: AgentProjection = {
      cellContaining: () => 0,
      dimensions: 3,
      layout: {
        cells: new Int32Array(MAP_WIDTH * MAP_HEIGHT),
        height: MAP_HEIGHT,
        width: MAP_WIDTH,
      },
      pixelOf: Int32Array.from([0]),
      plane: { kind: "sphere" },
    };
    const data: AgentData = {
      colour: new Float64Array(0),
      heading: Float64Array.from([0, 1, 0, 0, 0, 1]),
      positions: Float64Array.from([1, 0, 0, 0, 0, 2]),
      size: new Float64Array(0),
      slots: Uint32Array.from([0, 1]),
    };
    const marks = projectAgents(data, { ...DOTS, heading: ["a", "b", "c"] }, projection);
    // Longitude 0 is the middle column, the equator the middle row; the north pole is the top edge.
    expect(marks.x[0]).toBeCloseTo(MAP_WIDTH / 2, CLOSE);
    expect(marks.y[0]).toBeCloseTo(MAP_HEIGHT / 2, CLOSE);
    expect(marks.y[1]).toBeCloseTo(0, CLOSE);
    expect(marks.dx[0]).toBeCloseTo(1, CLOSE);
    expect(marks.dy[0]).toBeCloseTo(0, CLOSE);
  });
});

/** What projecting the agents of one registered model costs on an idle host in milliseconds, taken as the slowest of repeated runs there. */
const MS_PER_MODEL = 10;

describe("projecting a registered model's agents", () => {
  it(
    "shows every mote of each agent layer of every two-dimensional model with free motes",
    { timeout: budgetFor(listModels().length, MS_PER_MODEL) },
    () => {
      for (const model of listModels().filter((entry) => entry.agentLayers.length > 0)) {
        using world = createModelWorld(model.id, {}, 1);
        const sizes = world.space().axisSizes;
        if (sizes.length !== 2) {
          continue;
        }
        const choice = { axes: [0, 1] as const, fixed: [0, 0] };
        const projection = agentProjection(world, sliceLayout(world, choice), choice);
        for (const [index, spec] of world.agentLayers.entries()) {
          const data = world.agentData(index);
          const marks = projectAgents(data, spec, projection);
          expect(marks.x.length, `${model.id} ${spec.kind}`).toBe(data.slots.length);
          expect(marks.colour.length).toBe(data.slots.length);
          for (const x of marks.x) {
            expect(x).toBeGreaterThanOrEqual(0);
            expect(x).toBeLessThanOrEqual(Math.max(...sizes));
          }
        }
      }
    },
  );

  it("maps the planet's organisms onto its map", () => {
    using world = createModelWorld("planet", {}, 1);
    const choice = { axes: [0, 1] as const, fixed: [] };
    const layout = sliceLayout(world, choice);
    const projection = agentProjection(world, layout, choice);
    expect(projection.plane).toEqual({ kind: "sphere" });
    const [spec] = world.agentLayers;
    if (spec === undefined) {
      throw new RangeError("the planet has no agent layer");
    }
    const marks = projectAgents(world.agentData(0), spec, projection);
    expect(marks.x.length).toBe(marks.total);
    expect(marks.total).toBeGreaterThan(0);
    for (const [index, x] of marks.x.entries()) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(layout.width);
      expect(marks.y[index]).toBeLessThanOrEqual(layout.height);
    }
  });
});
