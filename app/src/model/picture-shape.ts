import type { Cell, Placement, PictureSize } from "./stage-geometry.ts";
import type { AgentMarks, StrokeMarks } from "@mearman/motes/web";

/** A point of a picture. */
export interface PicturePoint {
  readonly x: number;
  readonly y: number;
}

/**
 * How the stage draws a slice's cells: as the squares of its pixel grid, or as the hexagons of a hexagonal lattice, whose slice holds the cell of axial coordinates (q, r) at column q and row r. Its size and points are in units of a cell's width, from the top left of the drawing; the marks and strokes of a frame come in units of the slice's pixel grid, which `place` takes to the drawing.
 */
export interface PictureShape extends PictureSize {
  /** The cell drawn at a point, or undefined where no cell is. */
  readonly cellAt: (point: PicturePoint) => Cell | undefined;
  /** Where a point of the slice's pixel grid is drawn. */
  readonly place: (point: PicturePoint) => PicturePoint;
  /** Which way a unit heading in the slice's pixel grid points once drawn, as a unit vector; (0, 0), a mote at rest, stays so. */
  readonly turn: (heading: PicturePoint) => PicturePoint;
  /** The outline of the cells as points of the drawing, in order round it, or undefined where the drawing is the slice's pixel grid itself, which the cells fill. */
  readonly outline: readonly PicturePoint[] | undefined;
}

/**
 * A slice drawn as its pixel grid, a square to a cell.
 * @param slice - The slice's size in cells.
 * @returns The shape.
 */
export function squareShape(slice: PictureSize): PictureShape {
  const { height, width } = slice;

  return {
    cellAt: ({ x, y }) =>
      x >= 0 && x < width && y >= 0 && y < height
        ? { x: Math.floor(x), y: Math.floor(y) }
        : undefined,
    height,
    outline: undefined,
    place: (point) => point,
    turn: (heading) => heading,
    width,
  };
}

/** The scale of a CSS percentage. */
const PERCENT = 100;
/** Half a cell: where the centre of a pixel lies from its corner, and how far each row of hexagons is shifted from the row above it. */
const HALF = 0.5;
/** The distance between two rows of hexagons whose neighbours in a row are 1 apart: the height of the triangle the centres of three neighbours make. */
const ROW_SPACING = Math.sqrt(1 - HALF ** 2);
/** The distance from a hexagon's centre to its corners, the highest and lowest of them straight above and below it, when its width is 1. */
const CORNER = HALF / ROW_SPACING;

/**
 * The axial coordinates of the hexagon holding a point given by axial coordinates that need not be whole: the third cube coordinate makes the rounding exact at the corners, where rounding each of the two alone would choose a neighbour.
 * @param q - The first coordinate.
 * @param r - The second coordinate.
 * @returns The hexagon's own coordinates.
 */
function hexagonAt(q: number, r: number): readonly [number, number] {
  const s = -q - r;
  const [wholeQ, wholeR, wholeS] = [Math.round(q), Math.round(r), Math.round(s)];
  const [offQ, offR, offS] = [Math.abs(wholeQ - q), Math.abs(wholeR - r), Math.abs(wholeS - s)];
  if (offQ > offR && offQ > offS) {
    return [-wholeR - wholeS, wholeR];
  }

  return offR > offS ? [wholeQ, -wholeQ - wholeS] : [wholeQ, wholeR];
}

/**
 * The hexagon under a point of the plane the drawing of a hexagonal lattice is a part of.
 * @param point - The point, from the top left of the drawing in units of a cell's width.
 * @returns The hexagon's axial coordinates, which lie past the lattice's own for a point outside it.
 */
export function hexagonUnder(point: PicturePoint): { readonly q: number; readonly r: number } {
  const down = (point.y - CORNER) / ROW_SPACING;
  const [q, r] = hexagonAt(point.x - HALF - down * HALF, down);

  // Rounding a small negative number gives minus zero, which adding zero makes the plain zero of a first column or row.
  return { q: q + 0, r: r + 0 };
}

/**
 * The outline of a hexagonal lattice's cells: along the tops of the first row, down the right ends of the rows, back along the bottoms of the last row and up the left ends.
 * @param columns - The cells of a row.
 * @param rows - The rows.
 * @param centre - Where the centre of a cell is drawn.
 * @returns The corners, clockwise from the first cell's upper left one.
 */
function hexOutline(
  columns: number,
  rows: number,
  centre: (q: number, r: number) => PicturePoint,
): PicturePoint[] {
  // Each corner by its place round a cell's centre: straight above and below, and the four at its sides.
  const corner = (q: number, r: number, x: number, y: number): PicturePoint => {
    const { x: across, y: down } = centre(q, r);

    return { x: across + x, y: down + y };
  };
  const side = CORNER * HALF;
  const each = (count: number): number[] => Array.from({ length: count }, (_, index) => index);

  return [
    ...each(columns).flatMap((q) => [corner(q, 0, -HALF, -side), corner(q, 0, 0, -CORNER)]),
    ...each(rows).flatMap((r) => [
      corner(columns - 1, r, HALF, -side),
      corner(columns - 1, r, HALF, side),
    ]),
    ...each(columns)
      .toReversed()
      .flatMap((q) => [corner(q, rows - 1, 0, CORNER), corner(q, rows - 1, -HALF, side)]),
    ...each(rows)
      .toReversed()
      .flatMap((r) => [corner(0, r, -HALF, side), corner(0, r, -HALF, -side)]),
  ];
}

/**
 * A hexagonal lattice's slice drawn as its hexagons, corner up, as the engine places them: a row's cells are 1 apart, and each row lies half a cell to the right of the row above it, so the whole is a parallelogram and a cell's six neighbours lie at equal distances.
 * @param slice - The slice's size, which is the lattice's columns and rows.
 * @returns The shape.
 */
export function hexShape(slice: PictureSize): PictureShape {
  const { height: rows, width: columns } = slice;
  const centre = (q: number, r: number): PicturePoint => ({
    x: q + r * HALF + HALF,
    y: r * ROW_SPACING + CORNER,
  });

  return {
    cellAt: (point) => {
      const { q, r } = hexagonUnder(point);

      return q >= 0 && q < columns && r >= 0 && r < rows ? { x: q, y: r } : undefined;
    },
    height: (rows - 1) * ROW_SPACING + 2 * CORNER,
    outline: hexOutline(columns, rows, centre),
    // The slice puts the centre of cell (q, r) at (q + 1/2, r + 1/2).
    place: ({ x, y }) => centre(x - HALF, y - HALF),
    turn: ({ x, y }) => {
      const [across, down] = [x + y * HALF, y * ROW_SPACING];
      const length = Math.hypot(across, down);

      return length === 0 ? { x: 0, y: 0 } : { x: across / length, y: down / length };
    },
    width: columns + (rows - 1) * HALF,
  };
}

/**
 * The cell drawn under a point of the canvas.
 * @param point - The point in CSS pixels from the canvas's border-box corner.
 * @param placement - Where the picture is drawn, from `placementOf`.
 * @param shape - How the picture draws its cells.
 * @returns The cell, or undefined where none is drawn.
 */
export function cellUnder(
  point: PicturePoint,
  placement: Readonly<Placement>,
  shape: PictureShape,
): Cell | undefined {
  return shape.cellAt({
    x: ((point.x - placement.left) / placement.width) * shape.width,
    y: ((point.y - placement.top) / placement.height) * shape.height,
  });
}

/** What {@link cellMap} holds for a pixel no cell is drawn at. */
export const NO_CELL = -1;

/**
 * Which cell each pixel of a canvas shows, by the pixel's centre.
 * @param shape - How the picture draws its cells.
 * @param columns - The cells of a row of the slice.
 * @param canvas - The canvas's size in its own pixels.
 * @returns The cell's place in the slice, row by row, for each pixel, or {@link NO_CELL}.
 */
export function cellMap(
  shape: PictureShape,
  columns: number,
  canvas: Readonly<PictureSize>,
): Int32Array {
  const cells = new Int32Array(canvas.width * canvas.height);
  for (let pixel = 0; pixel < cells.length; pixel += 1) {
    const cell = shape.cellAt({
      x: (((pixel % canvas.width) + HALF) / canvas.width) * shape.width,
      y: ((Math.floor(pixel / canvas.width) + HALF) / canvas.height) * shape.height,
    });
    cells[pixel] = cell === undefined ? NO_CELL : cell.y * columns + cell.x;
  }

  return cells;
}

/** A length as a share of another, as CSS writes it. */
function percent(part: number, whole: number): string {
  return `${String((part / whole) * PERCENT)}%`;
}

/**
 * The CSS clip that cuts a canvas to the cells drawn on it.
 * @param shape - How the picture draws its cells.
 * @returns The polygon, or `none` for cells that fill the drawing.
 */
export function clipOf(shape: PictureShape): string {
  const { height, outline, width } = shape;

  return outline === undefined
    ? "none"
    : `polygon(${outline.map(({ x, y }) => `${percent(x, width)} ${percent(y, height)}`).join(", ")})`;
}

/**
 * A value of a mark or stroke.
 * @param values - The values.
 * @param index - Which.
 * @returns The value.
 * @throws RangeError when there is none, a broken invariant of the frame.
 */
function at(values: Readonly<Float32Array>, index: number): number {
  const value = values[index];
  if (value === undefined) {
    throw new RangeError(`no value ${String(index)} among ${String(values.length)}`);
  }

  return value;
}

/**
 * Takes points or vectors held as two arrays through a map.
 * @param xs - Their horizontal parts.
 * @param ys - Their vertical parts.
 * @param map - The map.
 * @returns The two arrays of what they become.
 */
function mapped(
  xs: Readonly<Float32Array>,
  ys: Readonly<Float32Array>,
  map: (point: PicturePoint) => PicturePoint,
): readonly [Float32Array, Float32Array] {
  const [x, y] = [new Float32Array(xs.length), new Float32Array(xs.length)];
  for (let index = 0; index < xs.length; index += 1) {
    const point = map({ x: at(xs, index), y: at(ys, index) });
    x[index] = point.x;
    y[index] = point.y;
  }

  return [x, y];
}

/**
 * The marks of an agent layer where a shape draws them.
 * @param marks - The marks, on the slice's pixel grid.
 * @param shape - How the picture draws its cells.
 * @returns The marks on the drawing, in units of a cell's width.
 */
export function placedMarks(marks: AgentMarks, shape: PictureShape): AgentMarks {
  if (shape.outline === undefined) {
    return marks;
  }
  const [x, y] = mapped(marks.x, marks.y, shape.place);
  const [dx, dy] = mapped(marks.dx, marks.dy, shape.turn);

  return { ...marks, dx, dy, x, y };
}

/**
 * A world's strokes where a shape draws them. Their widths are in units of a cell's width already.
 * @param strokes - The strokes, on the slice's pixel grid.
 * @param shape - How the picture draws its cells.
 * @returns The strokes on the drawing.
 */
export function placedStrokes(strokes: StrokeMarks, shape: PictureShape): StrokeMarks {
  if (shape.outline === undefined) {
    return strokes;
  }
  const [x0, y0] = mapped(strokes.x0, strokes.y0, shape.place);
  const [x1, y1] = mapped(strokes.x1, strokes.y1, shape.place);

  return { ...strokes, x0, x1, y0, y1 };
}
