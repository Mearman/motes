import { describe, expect, it } from "vitest";
import { createModelWorld } from "@mearman/motes-wasm";
import * as api from "@mearman/motes-wasm/model";
import type { ModelWorld, Stroke } from "@mearman/motes-wasm";
import {
  agentProjection,
  agentVolumeProjection,
  HEX_COLUMN_SPACING,
  pixelsOfCells,
  projectAgents,
} from "../src/web/agents.ts";
import type { AgentProjection } from "../src/web/agents.ts";
import { paletteColour } from "../src/web/palettes.ts";
import { sliceLayout } from "../src/web/slice.ts";
import { projectSegmentStrokes, projectStrokes } from "../src/web/strokes.ts";
import type { StrokeMarks } from "../src/web/strokes.ts";
import { volumeLayout } from "../src/web/volume.ts";
import { budgetFor } from "./support/test-budget.ts";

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

/**
 * A world built from the model API whose one walker, pen down, moves along the first axis every tick from a start.
 * @param space - Declares the space.
 * @param start - Where the walker starts.
 * @param next - Where a walker at a coordinate of the first axis moves to along it.
 * @param ticks - How many ticks it moves.
 * @returns The world after those ticks.
 */
function walked(
  space: (m: api.Model) => void,
  start: readonly number[],
  next: (coordinate: number) => number,
  ticks: number,
): ModelWorld {
  const m = api.model("walked");
  space(m);
  const walker = m.agents("walker", { steps: api.f64(0) });
  m.setup(1, () => {
    api.spawn(walker, {}, start);
  });
  m.rule("step", walker, "sequential", (me) => {
    me.penDown();
    me.moveTo(
      start.map((_, axis) =>
        axis === 0 ? next(api.coordinate(me.position, 0)) : api.coordinate(me.position, axis),
      ),
    );
  });
  const world = m.build(SEED);
  world.step(ticks);

  return world;
}

/** The side of a bin of the continuous spaces below, which is not one, so a coordinate and a bin are different units. */
const BIN = 2;
/** The extent of every axis of the continuous spaces below: four bins. */
const EXTENT = SIDE * BIN;
/** Where the walker of a continuous space lies along every axis after the first: half a bin in. */
const CONTINUOUS_ACROSS = 1;
/** The walker's step along the first axis, half a bin. */
const CONTINUOUS_STEP = 1;
/** The ticks that take the walker once round the space and over its seam: it starts half a step in (a quarter of a bin, at `HALF`). */
const CONTINUOUS_TICKS = EXTENT / CONTINUOUS_STEP;
/** Where each stroke of the continuous walker starts along the first axis, in bins: one per step from where the walker starts, and the piece past the seam from the space's start. */
const BINS_FROM = [
  ...Array.from({ length: CONTINUOUS_TICKS }, (_, step) => (HALF + step * CONTINUOUS_STEP) / BIN),
  0,
];
/** Where each stroke of the continuous walker ends along the first axis, in bins: the last whole step's end, the seam at the space's end, and where the last step lands past it. */
const BINS_TO = [
  ...Array.from(
    { length: CONTINUOUS_TICKS - 1 },
    (_, step) => (HALF + (step + 1) * CONTINUOUS_STEP) / BIN,
  ),
  SIDE,
  (HALF + CONTINUOUS_TICKS * CONTINUOUS_STEP - EXTENT) / BIN,
];
/** Where the continuous walker lies along every other axis, in bins. */
const BINS_ACROSS = CONTINUOUS_ACROSS / BIN;
/** What one tick of a one-walker world costs on an idle host, in milliseconds: the slowest of the runs measured stepped its ticks in under one each. */
const MS_PER_WALKER_TICK = 1;

/**
 * A move one step on along an axis.
 * @param step - The step.
 * @returns The move.
 */
function stepping(step: number): (coordinate: number) => number {
  return (coordinate) => coordinate + step;
}

/**
 * Declares a wrapped continuous space of four bins of two along each axis.
 * @param dimensions - Its number of axes.
 * @returns The declaration.
 */
function continuous(dimensions: number): (m: api.Model) => void {
  return (m) => {
    m.continuous(dimensions, EXTENT, BIN);
  };
}

/**
 * The start of the continuous walker in some dimensions.
 * @param dimensions - The number of axes.
 * @returns The point.
 */
function continuousStart(dimensions: number): number[] {
  return [HALF, ...Array.from({ length: dimensions - 1 }, () => CONTINUOUS_ACROSS)];
}

describe("projecting a drawing onto the slices of a strip, the bins of a continuous space and a network", () => {
  it("draws a strip's strokes along its middle row, the one across the seam in two pieces at either end", () => {
    using world = walked(
      (m) => {
        m.torus([SIDE]);
      },
      [0],
      stepping(1),
      SIDE,
    );
    const choice = { axes: [0, 1] as const, fixed: [0] };
    const frame = agentProjection(world, sliceLayout(world, choice), choice);
    expect(frame.plane.kind).toBe("line");
    const marks = projectStrokes(world.strokes(), frame);
    expect(Array.from(marks.x0)).toEqual([HALF, 1 + HALF, 2 + HALF, SIDE - HALF, 0]);
    expect(Array.from(marks.x1)).toEqual([1 + HALF, 2 + HALF, SIDE - HALF, SIDE, HALF]);
    expect(Array.from(marks.y0)).toEqual(Array.from({ length: SIDE + 1 }, () => HALF));
    expect(Array.from(marks.y1)).toEqual(Array.from({ length: SIDE + 1 }, () => HALF));
    expect(Array.from(marks.width)).toEqual(Array.from({ length: SIDE + 1 }, () => 1));
  });

  it.for([
    { dimensions: 1, name: "one dimension" },
    { dimensions: 2, name: "two dimensions" },
  ])(
    "draws the strokes of a continuous space in $name in units of a bin, as its motes are placed",
    { timeout: budgetFor(CONTINUOUS_TICKS, MS_PER_WALKER_TICK) },
    ({ dimensions }) => {
      using world = walked(
        continuous(dimensions),
        continuousStart(dimensions),
        stepping(CONTINUOUS_STEP),
        CONTINUOUS_TICKS,
      );
      const choice = { axes: [0, 1] as const, fixed: Array.from({ length: dimensions }, () => 0) };
      const frame = agentProjection(world, sliceLayout(world, choice), choice);
      expect(frame.plane).toMatchObject({ bin: BIN, kind: dimensions === 1 ? "line" : "lattice" });
      const marks = projectStrokes(world.strokes(), frame);
      const across = dimensions === 1 ? HALF : BINS_ACROSS;
      expect(Array.from(marks.x0)).toEqual(BINS_FROM);
      expect(Array.from(marks.x1)).toEqual(BINS_TO);
      expect(Array.from(marks.y0)).toEqual(BINS_FROM.map(() => across));
      expect(Array.from(marks.y1)).toEqual(BINS_FROM.map(() => across));
      expect(Array.from(marks.width)).toEqual(BINS_FROM.map(() => 1 / BIN));
    },
  );

  it(
    "draws the strokes of a continuous space in three dimensions in its box in units of a bin",
    { timeout: budgetFor(CONTINUOUS_TICKS, MS_PER_WALKER_TICK) },
    () => {
      const dimensions = 3;
      using world = walked(
        continuous(dimensions),
        continuousStart(dimensions),
        stepping(CONTINUOUS_STEP),
        CONTINUOUS_TICKS,
      );
      const axes = [0, 1, 2] as const;
      const frame = agentVolumeProjection(world, volumeLayout(world, axes, [0, 0, 0]), axes);
      expect(frame.plane).toMatchObject({ bin: BIN, kind: "volume" });
      const marks = projectStrokes(world.strokes(), frame);
      expect(Array.from(marks.x0)).toEqual(BINS_FROM);
      expect(Array.from(marks.x1)).toEqual(BINS_TO);
      expect(Array.from(marks.y0)).toEqual(BINS_FROM.map(() => BINS_ACROSS));
      expect(Array.from(marks.z1)).toEqual(BINS_FROM.map(() => BINS_ACROSS));
      expect(Array.from(marks.width)).toEqual(BINS_FROM.map(() => 1 / BIN));
    },
  );

  it("draws a network's strokes between the cells of its strip, a link across the strip as one line", () => {
    using world = walked(
      (m) => {
        m.smallWorld(SIDE, 1, 0, 1);
      },
      [0],
      (node) => (node + 1) % SIDE,
      SIDE,
    );
    const choice = { axes: [0, 1] as const, fixed: [] };
    const frame = agentProjection(world, sliceLayout(world, choice), choice);
    expect(frame.plane.kind).toBe("cells");
    const marks = projectStrokes(world.strokes(), frame);
    // Four steps round a ring of four nodes, each to the next node: a network has no seam, so the link from the last node back to the first is one stroke between their cells.
    expect(Array.from(marks.x0)).toEqual([HALF, 1 + HALF, 2 + HALF, SIDE - HALF]);
    expect(Array.from(marks.x1)).toEqual([1 + HALF, 2 + HALF, SIDE - HALF, HALF]);
    expect(Array.from(marks.y0)).toEqual(Array.from({ length: SIDE }, () => HALF));
    expect(marks.total).toBe(SIDE);
  });
});

/** The hexagonal lattice below: five columns and four rows, both wrapped. */
const HEX_COLUMNS = 5;
const HEX_ROWS = 4;
/** The distance between two rows of hexagons; two side by side are {@link HEX_COLUMN_SPACING} apart. */
const HEX_DOWN = 1.5;
/** The row the walker along a row walks, and the column the walker down the lattice walks. */
const HEX_ROW = 1;
const HEX_COLUMN = 2;
/** Digits a placed end and a width agree to: the marks are held as 32-bit floats, about seven significant digits, and the plane's coordinates are irrational multiples of the axial ones. */
const HEX_DIGITS = 6;
/** How far past the picture's edge a placed end may round: the most `toBeCloseTo` allows at {@link HEX_DIGITS}. */
const HEX_SLACK = 5e-7;

/**
 * The centre of a hexagon of the lattice, as the engine places cell (q, r).
 * @param q - Its column.
 * @param r - Its row.
 * @returns The point.
 */
function hexCentre(q: number, r: number): number[] {
  return [HEX_COLUMN_SPACING * (q + r * HALF), HEX_DOWN * r];
}

/**
 * A world on the wrapped hexagonal lattice with one walker that starts at a cell's centre and steps by a fixed move in the plane each tick with its pen down.
 * @param start - The axial coordinates of the cell it starts in.
 * @param step - Its move in the plane.
 * @param ticks - How many ticks it moves.
 * @returns The world after those ticks.
 */
function hexWalked(
  start: readonly [number, number],
  step: readonly number[],
  ticks: number,
): ModelWorld {
  const m = api.model("honeycomb");
  m.hex(HEX_COLUMNS, HEX_ROWS);
  const walker = m.agents("walker", { steps: api.f64(0) });
  m.setup(1, () => {
    api.spawn(walker, {}, hexCentre(...start));
  });
  m.rule("step", walker, "sequential", (me) => {
    me.penDown();
    me.moveTo(me.position.map((value, axis) => value + (step[axis] ?? 0)));
  });
  m.agentLayer(walker, "Walkers", { class: 1 });
  const world = m.build(SEED);
  world.step(ticks);

  return world;
}

/**
 * Checks that some placed coordinates are the expected ones to the digits a placed end agrees to.
 * @param actual - The placed coordinates.
 * @param expected - The expected ones.
 */
function expectClose(actual: Float32Array, expected: readonly number[]): void {
  expect(actual).toHaveLength(expected.length);
  for (const [index, value] of expected.entries()) {
    expect(actual[index]).toBeCloseTo(value, HEX_DIGITS);
  }
}

/** Whole numbers from 0 below a count. */
function upTo(count: number): number[] {
  return Array.from({ length: count }, (_, index) => index);
}

describe("projecting a drawing onto a hexagonal lattice's picture", () => {
  const choice = { axes: [0, 1] as const, fixed: [] };

  it("lays the lattice out as its axial grid, a pixel per cell in cell order", () => {
    using world = hexWalked([0, HEX_ROW], [HEX_COLUMN_SPACING, 0], 0);
    const layout = sliceLayout(world, choice);
    expect([layout.width, layout.height]).toEqual([HEX_COLUMNS, HEX_ROWS]);
    expect(Array.from(layout.cells)).toEqual(upTo(HEX_COLUMNS * HEX_ROWS));
    expect(agentProjection(world, layout, choice).plane).toEqual({
      columns: HEX_COLUMNS,
      kind: "hex",
      rows: HEX_ROWS,
      wrapQ: true,
      wrapR: true,
    });
  });

  it("draws the strokes along a row between cell centres, the one across the seam of q in two pieces at either end", () => {
    using world = hexWalked([0, HEX_ROW], [HEX_COLUMN_SPACING, 0], HEX_COLUMNS);
    const frame = agentProjection(world, sliceLayout(world, choice), choice);
    const marks = projectStrokes(world.strokes(), frame);
    const centres = upTo(HEX_COLUMNS - 1).map((q) => q + HALF);
    expectClose(marks.x0, [...centres, HEX_COLUMNS - HALF, 0]);
    expectClose(marks.x1, [...centres.map((x) => x + 1), HEX_COLUMNS, HALF]);
    expectClose(
      marks.y0,
      upTo(HEX_COLUMNS + 1).map(() => HEX_ROW + HALF),
    );
    expectClose(
      marks.y1,
      upTo(HEX_COLUMNS + 1).map(() => HEX_ROW + HALF),
    );
    expectClose(
      marks.width,
      upTo(HEX_COLUMNS + 1).map(() => 1 / HEX_COLUMN_SPACING),
    );
  });

  it("draws the strokes down the lattice, the one across the seam of r in two pieces at the top and bottom", () => {
    // A step to the hexagon below and to the right adds one to r and keeps q.
    using world = hexWalked([HEX_COLUMN, 0], [HEX_COLUMN_SPACING * HALF, HEX_DOWN], HEX_ROWS);
    const frame = agentProjection(world, sliceLayout(world, choice), choice);
    const marks = projectStrokes(world.strokes(), frame);
    const centres = upTo(HEX_ROWS - 1).map((r) => r + HALF);
    expectClose(
      marks.x0,
      upTo(HEX_ROWS + 1).map(() => HEX_COLUMN + HALF),
    );
    expectClose(
      marks.x1,
      upTo(HEX_ROWS + 1).map(() => HEX_COLUMN + HALF),
    );
    expectClose(marks.y0, [...centres, HEX_ROWS - HALF, 0]);
    expectClose(marks.y1, [...centres.map((y) => y + 1), HEX_ROWS, HALF]);
  });

  it("draws a step over the corner where both seams meet as pieces that each end on an edge of the picture", () => {
    // From the last column of the first row, a step to the hexagon above and to the right adds one to q and takes one from r, crossing both seams.
    using world = hexWalked([HEX_COLUMNS - 1, 0], [HEX_COLUMN_SPACING * HALF, -HEX_DOWN], 1);
    const frame = agentProjection(world, sliceLayout(world, choice), choice);
    const marks = projectStrokes(world.strokes(), frame);
    // The engine splits the stroke at the seams it crosses, and each piece is one line.
    expect(marks.x0.length).toBeGreaterThan(1);
    expect(marks.total).toBe(marks.x0.length);
    const ends = upTo(marks.x0.length).flatMap((line) => [
      [marks.x0[line] ?? 0, marks.y0[line] ?? 0],
      [marks.x1[line] ?? 0, marks.y1[line] ?? 0],
    ]);
    // The walk starts at the centre of the last column's first cell and ends at that of the first column's last row.
    expect(ends.at(0)?.[0]).toBeCloseTo(HEX_COLUMNS - HALF, HEX_DIGITS);
    expect(ends.at(0)?.[1]).toBeCloseTo(HALF, HEX_DIGITS);
    expect(ends.at(-1)?.[0]).toBeCloseTo(HALF, HEX_DIGITS);
    expect(ends.at(-1)?.[1]).toBeCloseTo(HEX_ROWS - HALF, HEX_DIGITS);
    for (const [x, y] of ends) {
      expect(x).toBeGreaterThanOrEqual(-HEX_SLACK);
      expect(x).toBeLessThanOrEqual(HEX_COLUMNS + HEX_SLACK);
      expect(y).toBeGreaterThanOrEqual(-HEX_SLACK);
      expect(y).toBeLessThanOrEqual(HEX_ROWS + HEX_SLACK);
    }
  });

  it("places a mote within the pixel of the cell holding it, past a seam where its cell is", () => {
    // Along the row past the last column: the mote's x has run past the lattice, and the engine folds it into the first column.
    using world = hexWalked([0, HEX_ROW], [HEX_COLUMN_SPACING, 0], HEX_COLUMNS + 1);
    const frame = agentProjection(world, sliceLayout(world, choice), choice);
    const [spec] = world.agentLayers;
    if (spec === undefined) {
      throw new Error("the world has no agent layer");
    }
    const marks = projectAgents(world.agentData(0), spec, frame);
    expectClose(marks.x, [1 + HALF]);
    expectClose(marks.y, [HEX_ROW + HALF]);
  });
});

/** A ring of three segments, each of two cells along it and four around it. */
const RING = { axialCells: 2, circCells: SIDE, segments: 3 };
/** The last cell along the whole ring. */
const RING_END = RING.axialCells * RING.segments - 1;

/**
 * The lines a segment of the ring shows of some strokes, each from its start to its end across and down.
 * @param segment - The segment.
 * @param strokes - The strokes.
 * @returns The lines, in the order drawn.
 */
function segmentLines(segment: number, strokes: readonly Stroke[]): number[][] {
  return linesOf(projectSegmentStrokes([{ ...RING, segment, strokes }], RING));
}

function linesOf({ x0, x1, y0, y1 }: StrokeMarks): number[][] {
  return Array.from(x0, (x, line) =>
    [x, y0[line], x1[line], y1[line]].map((value) => value ?? Number.NaN),
  );
}

describe("projecting the drawing of a ring onto a segment's unwrapped slice", () => {
  it("joins the centres of cells, around the tube across and along the ring down", () => {
    expect(segmentLines(0, [stroke([0, 1, 0], [1, 1, 0]), stroke([1, 1, 0], [1, 2, 0])])).toEqual([
      [1 + HALF, HALF, 1 + HALF, 1 + HALF],
      [1 + HALF, 1 + HALF, 2 + HALF, 1 + HALF],
    ]);
  });

  it("draws a stroke over the seam around the tube on both sides of the picture", () => {
    expect(segmentLines(0, [stroke([0, SIDE - 1, 0], [0, 0, 0])])).toEqual([
      [0, HALF, HALF, HALF],
      [SIDE - HALF, HALF, SIDE, HALF],
    ]);
  });

  it("cuts a stroke into the next segment at the edge between them, over the ring's seam too", () => {
    const next = [stroke([1, 0, 0], [2, 0, 0])];
    expect(segmentLines(0, next)).toEqual([[HALF, 1 + HALF, HALF, 2]]);
    expect(segmentLines(1, next)).toEqual([[HALF, 0, HALF, HALF]]);
    expect(segmentLines(2, next)).toEqual([]);
    const round = [stroke([RING_END, 0, 0], [0, 0, 0])];
    expect(segmentLines(2, round)).toEqual([[HALF, 1 + HALF, HALF, 2]]);
    expect(segmentLines(0, round)).toEqual([[HALF, 0, HALF, HALF]]);
    expect(segmentLines(1, round)).toEqual([]);
  });

  it("shows a move from shell to shell as a point, in its own segment alone", () => {
    const outwards = [stroke([1, 1, 0], [1, 1, 1])];
    expect(segmentLines(0, outwards)).toEqual([[1 + HALF, 1 + HALF, 1 + HALF, 1 + HALF]]);
    expect(segmentLines(1, outwards)).toEqual([]);
  });

  it("stretches the drawing of a tier in coarser cells over the picture, and counts every stroke of each", () => {
    const pen = { colour: 1, width: WIDTH };
    const marks = projectSegmentStrokes(
      [
        { ...RING, segment: 0, strokes: [stroke([0, 0, 0], [1, 0, 0])] },
        {
          axialCells: 1,
          circCells: 2,
          segment: 1,
          segments: 3,
          strokes: [stroke([1, 0, 0], [1, 1, 0], pen), stroke([0, 0, 0], [0, 1, 0], pen)],
        },
      ],
      RING,
    );
    expect(linesOf(marks)).toEqual([
      [HALF, HALF, HALF, 1 + HALF],
      [1, 1, 2 + 1, 1],
    ]);
    expect(Array.from(marks.width)).toEqual([1, 2 * WIDTH]);
    expect(rgb(marks.colour[1])).toEqual([...paletteColour("categorical", (1 + HALF) / CLASSES)]);
    expect(marks.total).toBe(DEPTH);
    expect(marks.z0).toHaveLength(0);
  });
});
