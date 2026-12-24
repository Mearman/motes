import { createModelWorld } from "@mearman/motes-wasm";
import type { ModelDefinition } from "@mearman/motes-wasm";
import { describe, expect, it } from "vitest";
import { hexPixel } from "../../src/web/agents.ts";
import { findModel } from "../src/catalogue.ts";
import {
  cellMap,
  cellUnder,
  clipOf,
  hexShape,
  NO_CELL,
  placedMarks,
  placedStrokes,
  squareShape,
} from "../src/model/picture-shape.ts";
import type { PicturePoint } from "../src/model/picture-shape.ts";
import { renderThumbnail } from "../src/thumbnail.ts";

/** A lattice whose sides differ, so a mistaken side shows. */
const SLICE = { height: 4, width: 7 };
/** Every cell of it, by its axial coordinates. */
const CELLS = Array.from({ length: SLICE.height }, (_, r) =>
  Array.from({ length: SLICE.width }, (__, q) => ({ q, r })),
).flat();
/** The digits a distance is compared to: marks are held in single precision. */
const DIGITS = 5;
/** A cell with a neighbour on every side. */
const INNER = { q: 3, r: 2 };
/** The steps to a cell's neighbours in axial coordinates, one for each side of a hexagon. */
const NEIGHBOURS = [
  { q: 1, r: 0 },
  { q: 0, r: 1 },
  { q: -1, r: 1 },
  { q: -1, r: 0 },
  { q: 0, r: -1 },
  { q: 1, r: -1 },
];
const HALF = 0.5;
/** The angle between two neighbours. */
const SIXTH_TURN = Math.PI / (NEIGHBOURS.length / 2);
/** The area of a hexagon 1 wide: that of the rectangle a cell's step along its row and to the next row makes. */
const HEXAGON_AREA = Math.sin(SIXTH_TURN);
/** How far from a hexagon's centre a point is certainly within it: just short of its sides, half its width away. */
const WITHIN = 0.49;
/** The canvas pixels to a cell's width where a canvas is filled. */
const DENSITY = 20;
/** The share by which the pixels a cell gets may differ from its area, for pixels its slanted sides cut. */
const FILL_TOLERANCE = 0.05;
/** The bytes of a pixel, the last of them its alpha, and an opaque pixel's alpha. */
const PIXEL_BYTES = 4;
const OPAQUE = 255;
/** The side of the lattice the engine builds. */
const SIDE = 5;

const SHAPE = hexShape(SLICE);

/** Where the centre of a cell is drawn. */
function centre(cell: Readonly<{ q: number; r: number }>): PicturePoint {
  return SHAPE.place({ x: cell.q + HALF, y: cell.r + HALF });
}

/** The registered model on a hexagonal lattice. */
function hexagonalModel(): ModelDefinition {
  const model = findModel("hex-trails");
  if (model === undefined) {
    throw new Error("the engine registers no hexagonal model");
  }

  return model;
}

describe("a hexagonal lattice's picture", () => {
  it("draws a cell's neighbours at one distance from it", () => {
    const from = centre(INNER);
    for (const step of NEIGHBOURS) {
      const to = centre({ q: INNER.q + step.q, r: INNER.r + step.r });
      expect(Math.hypot(to.x - from.x, to.y - from.y)).toBeCloseTo(1, DIGITS);
    }
  });

  it("picks each cell of the engine's lattice where the engine centres it", () => {
    const [layer] = hexagonalModel().layers;
    if (layer === undefined) {
      throw new Error("the hexagonal model has no layer");
    }
    using world = createModelWorld("hex-trails", { size: SIDE }, 1);
    const shape = hexShape({ height: SIDE, width: SIDE });
    const lattice = world.tierView(layer.kind);
    const cells = Array.from({ length: lattice.space().cellCount }, (_, cell) => cell);
    const picked = cells.map((cell) => {
      const found = shape.cellAt(shape.place(hexPixel([...lattice.centreOf(cell)])));

      return found === undefined ? undefined : found.y * SIDE + found.x;
    });
    expect(picked).toEqual(cells);
  });

  it("holds each hexagon whole, and no cell in the corners the slant leaves", () => {
    for (const cell of CELLS) {
      const { x, y } = centre(cell);
      const near = NEIGHBOURS.map((_, side) => ({
        x: x + WITHIN * Math.cos(side * SIXTH_TURN),
        y: y + WITHIN * Math.sin(side * SIXTH_TURN),
      }));
      expect(near.map((point) => SHAPE.cellAt(point))).toEqual(
        near.map(() => ({ x: cell.q, y: cell.r })),
      );
      expect(
        near.every(
          (point) => point.x > 0 && point.x < SHAPE.width && point.y > 0 && point.y < SHAPE.height,
        ),
      ).toBe(true);
    }
    expect(SHAPE.cellAt({ x: SHAPE.width - HALF, y: HALF })).toBeUndefined();
    expect(SHAPE.cellAt({ x: HALF, y: SHAPE.height - HALF })).toBeUndefined();
  });

  it("is cut to an outline that reaches every edge of the picture and holds the hexagons' area", () => {
    const outline = SHAPE.outline ?? [];
    expect(Math.min(...outline.map(({ x }) => x))).toBeCloseTo(0, DIGITS);
    expect(Math.min(...outline.map(({ y }) => y))).toBeCloseTo(0, DIGITS);
    expect(Math.max(...outline.map(({ x }) => x))).toBeCloseTo(SHAPE.width, DIGITS);
    expect(Math.max(...outline.map(({ y }) => y))).toBeCloseTo(SHAPE.height, DIGITS);
    // Twice the area the outline encloses, by the shoelace formula.
    const twice = outline.reduce((sum, { x, y }, index) => {
      const next = outline[(index + 1) % outline.length];

      return next === undefined ? sum : sum + x * next.y - next.x * y;
    }, 0);
    expect(Math.abs(twice) / 2).toBeCloseTo(HEXAGON_AREA * CELLS.length, DIGITS);
    expect(clipOf(SHAPE)).toMatch(/^polygon\(/u);
    expect(clipOf(squareShape(SLICE))).toBe("none");
  });

  it("fills a canvas with every cell in like measure", () => {
    const cells = cellMap(SHAPE, SLICE.width, {
      height: Math.round(SHAPE.height * DENSITY),
      width: Math.round(SHAPE.width * DENSITY),
    });
    const counts = new Map<number, number>();
    for (const cell of cells) {
      counts.set(cell, (counts.get(cell) ?? 0) + 1);
    }
    expect(counts.delete(NO_CELL)).toBe(true);
    expect(counts.size).toBe(CELLS.length);
    for (const count of counts.values()) {
      const area = count / (DENSITY * DENSITY);
      expect(Math.abs(area / HEXAGON_AREA - 1)).toBeLessThan(FILL_TOLERANCE);
    }
  });

  it("points a heading where the plane has it, and leaves a mote at rest", () => {
    expect(SHAPE.turn({ x: 0, y: 0 })).toEqual({ x: 0, y: 0 });
    expect(SHAPE.turn({ x: 1, y: 0 })).toEqual({ x: 1, y: 0 });
    // Down a column of the slice is a sixth of a turn below a row of the lattice.
    const down = SHAPE.turn({ x: 0, y: 1 });
    expect(Math.atan2(down.y, down.x)).toBeCloseTo(SIXTH_TURN, DIGITS);
    expect(Math.hypot(down.x, down.y)).toBeCloseTo(1, DIGITS);
  });

  it("draws marks and strokes on the cells they lie on, and leaves those of squares as they are", () => {
    const none = new Float32Array(0);
    const [column, row] = [INNER.q + HALF, INNER.r + HALF];
    const marks = {
      colour: Uint32Array.of(0),
      dx: none,
      dy: none,
      dz: none,
      size: none,
      total: 1,
      x: Float32Array.of(column),
      y: Float32Array.of(row),
      z: none,
    };
    // Along the row to the next cell.
    const strokes = {
      colour: Uint32Array.of(0),
      total: 1,
      width: Float32Array.of(HALF),
      x0: Float32Array.of(column),
      x1: Float32Array.of(column + 1),
      y0: Float32Array.of(row),
      y1: Float32Array.of(row),
      z0: none,
      z1: none,
    };
    const { x, y } = centre(INNER);
    const placed = placedMarks(marks, SHAPE);
    expect(placed.x[0]).toBeCloseTo(x, DIGITS);
    expect(placed.y[0]).toBeCloseTo(y, DIGITS);
    const drawn = placedStrokes(strokes, SHAPE);
    expect(drawn.x0[0]).toBeCloseTo(x, DIGITS);
    expect(drawn.x1[0]).toBeCloseTo(x + 1, DIGITS);
    expect(drawn.y1[0]).toBeCloseTo(y, DIGITS);
    expect(placedMarks(marks, squareShape(SLICE))).toBe(marks);
    expect(placedStrokes(strokes, squareShape(SLICE))).toBe(strokes);
  });

  it("is picked through the place it is drawn at", () => {
    const placement = {
      height: SHAPE.height * DENSITY,
      left: DENSITY,
      top: SIDE,
      width: SHAPE.width * DENSITY,
    };
    const { x, y } = centre(INNER);
    const point = { x: placement.left + x * DENSITY, y: placement.top + y * DENSITY };
    expect(cellUnder(point, placement, SHAPE)).toEqual({ x: INNER.q, y: INNER.r });
    expect(cellUnder({ x: 0, y: 0 }, placement, SHAPE)).toBeUndefined();
  });
});

describe("a hexagonal model's thumbnail", () => {
  it("is a whole square of a lattice that wraps", () => {
    const { height, pixels, width } = renderThumbnail(hexagonalModel());
    expect(height).toBe(width);
    const alphas = pixels.filter((_, index) => index % PIXEL_BYTES === PIXEL_BYTES - 1);
    expect(alphas.every((alpha) => alpha === OPAQUE)).toBe(true);
  });
});
