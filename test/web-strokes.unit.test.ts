import { describe, expect, it } from "vitest";
import { createModelWorld } from "@mearman/motes-wasm";
import * as api from "@mearman/motes-wasm/model";
import type { Stroke } from "@mearman/motes-wasm";
import { agentProjection, pixelsOfCells } from "../src/web/agents.ts";
import type { AgentProjection } from "../src/web/agents.ts";
import { paletteColour } from "../src/web/palettes.ts";
import { sliceLayout } from "../src/web/slice.ts";
import { projectStrokes } from "../src/web/strokes.ts";

const SIDE = 4;
const DEPTH = 3;
const HALF = 0.5;
const QUARTER = 0.25;
/** The seam of the torus's last axis, half a cell past its last centre. */
const SEAM = SIDE - HALF;
const WIDTH = 0.75;
/** The categorical palette's classes, and a class past them that wraps to the second. */
const CLASSES = 8;
const WRAPPED_CLASS = CLASSES + 1;
const BITS = 8;
const BYTE = 0xff;
const MAP_WIDTH = 8;
const MAP_HEIGHT = 4;
const SEED = 7;
const CLOSE = 5;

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

/**
 * A stroke of mote 0 at tick 0 in colour 0 and of width 1 unless given.
 * @param start - Where it starts.
 * @param end - Where it ends.
 * @param pen - Its colour and width.
 * @returns The stroke.
 */
function stroke(
  start: readonly number[],
  end: readonly number[],
  pen: Readonly<{ colour: number; width: number }> = { colour: 0, width: 1 },
): Stroke {
  return { ...pen, end, mote: 0, start, tick: 0 };
}

function rgb(colour: number | undefined): number[] {
  if (colour === undefined) {
    throw new RangeError("no stroke");
  }

  return [(colour >> (BITS * 2)) & BYTE, (colour >> BITS) & BYTE, colour & BYTE];
}

describe("projecting a drawing onto a lattice slice", () => {
  it("joins cell centres, and draws the two pieces of a stroke across a seam on either side of the picture", () => {
    const marks = projectStrokes(
      [stroke([0, 0], [1, 0]), stroke([SIDE - 1, 1], [SEAM, 1]), stroke([-HALF, 1], [0, 1])],
      latticeProjection([SIDE, SIDE], 0),
    );
    expect(Array.from(marks.x0)).toEqual([HALF, SIDE - HALF, 0]);
    expect(Array.from(marks.x1)).toEqual([1 + HALF, SIDE, HALF]);
    expect(Array.from(marks.y0)).toEqual([HALF, 1 + HALF, 1 + HALF]);
    expect(Array.from(marks.y1)).toEqual([HALF, 1 + HALF, 1 + HALF]);
    expect(marks.z0).toHaveLength(0);
    expect(marks.total).toBe(DEPTH);
  });

  it("shows only strokes whose midpoint is within half a cell of the cut of a three-dimensional lattice", () => {
    const marks = projectStrokes(
      [
        stroke([0, 0, 1], [1, 0, 1]),
        stroke([0, 0, 0], [1, 0, 0]),
        stroke([0, 1, 1 - QUARTER], [0, 2, 1 + HALF]),
      ],
      latticeProjection([SIDE, SIDE, DEPTH], 1),
    );
    expect(Array.from(marks.y0)).toEqual([HALF, 1 + HALF]);
    expect(Array.from(marks.y1)).toEqual([HALF, 2 + HALF]);
    expect(marks.total).toBe(DEPTH);
  });

  it("colours a stroke by its pen's class of the categorical palette and keeps its width in cells", () => {
    const marks = projectStrokes(
      [
        stroke([0, 0], [1, 0], { colour: 1, width: WIDTH }),
        stroke([1, 1], [2, 1], { colour: WRAPPED_CLASS, width: 1 }),
      ],
      latticeProjection([SIDE, SIDE], 0),
    );
    const second = [...paletteColour("categorical", (1 + HALF) / CLASSES)];
    expect(rgb(marks.colour[0])).toEqual(second);
    expect(rgb(marks.colour[1])).toEqual(second);
    expect(Array.from(marks.width)).toEqual([WIDTH, 1]);
  });
});

describe("projecting a drawing onto other views", () => {
  it("draws a stroke across a sphere map's edge from each side and widens it to the map's scale", () => {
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
    // Two points on the equator a quarter radian either side of the map's edge at 180 degrees.
    const near = Math.PI - QUARTER;
    const marks = projectStrokes(
      [stroke([Math.cos(near), Math.sin(near), 0], [Math.cos(-near), Math.sin(-near), 0])],
      projection,
    );
    expect(marks.x0).toHaveLength(2);
    expect(marks.x1[0]).toBeGreaterThan(MAP_WIDTH);
    expect(marks.x0[1]).toBeLessThan(0);
    expect(marks.width[0]).toBeCloseTo(MAP_WIDTH / (2 * Math.PI), CLOSE);
  });

  it("draws the strokes of a world built from the model API on its slice", () => {
    const m = api.model("drawn");
    m.torus([SIDE, SIDE]);
    const walker = m.agents("walker", { steps: api.f64(0) });
    m.setup(1, () => {
      api.spawn(walker, {}, [0, 0]);
    });
    m.rule("step", walker, "sequential", (me) => {
      me.penDown();
      me.moveTo([api.coordinate(me.position, 0) + 1, api.coordinate(me.position, 1)]);
    });
    const world = m.build(SEED);
    world.step(SIDE);
    const choice = { axes: [0, 1] as const, fixed: [0, 0] };
    const layout = sliceLayout(world, choice);
    const marks = projectStrokes(world.strokes(), agentProjection(world, layout, choice));
    // Four steps across a torus four wide: three whole strokes and the last split at the seam.
    expect(Array.from(marks.x0)).toEqual([HALF, 1 + HALF, 2 + HALF, SIDE - HALF, 0]);
    expect(Array.from(marks.x1)).toEqual([1 + HALF, 2 + HALF, SIDE - HALF, SIDE, HALF]);
    using registered = createModelWorld("life", {}, SEED);
    expect(registered.strokes()).toEqual([]);
  });
});
