import { cos, sin } from "../core/math.ts";
import type { CubicLattice } from "../core/cubic-lattice.ts";
import type { Cell, Space } from "../core/topology.ts";
import type { World } from "../core/world-types.ts";

/**
 * Which two dimensions of a space to show and where to cut through the others.
 */
export interface SliceChoice {
  /** The cubic axes drawn horizontally and vertically, as indices into the lattice's axes. Ignored for a one-dimensional lattice, which is drawn as a strip, and for hexagonal and geodesic spaces, whose projections are fixed. */
  readonly axes: readonly [number, number];
  /** One integer coordinate per lattice axis, giving the position of the cut along every axis that is not drawn. The entries at the drawn axes are ignored. Ignored for non-cubic spaces. */
  readonly fixed: readonly number[];
  /** The width in pixels of the equirectangular map of a geodesic sphere, which is twice as wide as it is tall. Defaults to {@link GEODESIC_MAP_WIDTH}. Ignored for other spaces. */
  readonly mapWidth?: number;
}

/**
 * Which cell each pixel of a slice shows, row by row from the top: pixel (x, y) is entry `y * width + x`.
 */
export interface SliceLayout {
  /** The number of pixels per row. */
  readonly width: number;
  /** The number of rows. */
  readonly height: number;
  /** The cell shown by each pixel. */
  readonly cells: Readonly<Int32Array>;
}

/**
 * A field read through a layout.
 */
export interface Slice extends SliceLayout {
  /** The field's value at each pixel's cell, in the order of `cells`. */
  readonly values: Float64Array;
}

/**
 * The field of an anchored kind that a slice reads.
 */
export interface LayerField {
  /** The kind's name. */
  readonly kind: string;
  /** The field's name. */
  readonly field: string;
}

/** The width of a geodesic sphere's map unless a choice says otherwise. */
export const GEODESIC_MAP_WIDTH = 128;

const HALF = 0.5;
const FULL_TURN = 2 * Math.PI;
const HALF_TURN = Math.PI;
const MAP_ASPECT = 2;
const VECTOR_LENGTH = 3;

function isCubic(space: Space): space is CubicLattice {
  return "axes" in space && "cellAt" in space && "coordinatesOf" in space;
}

type HexLike = Space & {
  readonly cellAt: (q: number, r: number) => Cell | undefined;
  readonly coordinatesOf: (cell: Cell) => readonly [number, number];
};

function isHex(space: Space): space is HexLike {
  return !("axes" in space) && "cellAt" in space && "coordinatesOf" in space;
}

function checkInteger(name: string, value: number, low: number, high: number): void {
  if (!Number.isInteger(value) || value < low || value > high) {
    throw new RangeError(`${name} must be an integer in [${String(low)}, ${String(high)}]`);
  }
}

function cubicLayout(lattice: CubicLattice, choice: SliceChoice): SliceLayout {
  const { axes } = lattice;
  const sizeOf = (index: number): number => axes[index]?.size ?? 1;
  if (axes.length === 1) {
    return {
      cells: Int32Array.from({ length: sizeOf(0) }, (_, cell) => cell),
      height: 1,
      width: sizeOf(0),
    };
  }
  const [across, down] = choice.axes;
  checkInteger("the horizontal axis", across, 0, axes.length - 1);
  checkInteger("the vertical axis", down, 0, axes.length - 1);
  if (across === down) {
    throw new RangeError("a slice needs two different axes");
  }
  if (choice.fixed.length !== axes.length) {
    throw new RangeError(
      `a slice needs one fixed coordinate per axis, received ${String(choice.fixed.length)}`,
    );
  }
  const point = [...choice.fixed];
  for (const [index, value] of choice.fixed.entries()) {
    if (index !== across && index !== down) {
      checkInteger(`the fixed coordinate of axis ${String(index)}`, value, 0, sizeOf(index) - 1);
    }
  }
  const width = sizeOf(across);
  const height = sizeOf(down);
  const cells = new Int32Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      point[across] = x;
      point[down] = y;
      const cell = lattice.cellAt(point);
      if (cell === undefined) {
        throw new RangeError("a slice coordinate fell outside the lattice");
      }
      cells[y * width + x] = cell;
    }
  }

  return { cells, height, width };
}

function hexLayout(lattice: HexLike): SliceLayout {
  // The lattice does not publish its shape, so the columns are the cells before the first of row 1 (all of them for a single row).
  let width = 0;
  while (width < lattice.cellCount && lattice.coordinatesOf(width)[1] === 0) {
    width += 1;
  }

  return {
    cells: Int32Array.from({ length: lattice.cellCount }, (_, cell) => cell),
    height: lattice.cellCount / width,
    width,
  };
}

const geodesicMaps = new WeakMap<Space, Map<number, Int32Array>>();

function geodesicLayout(sphere: Space, mapWidth: number): SliceLayout {
  checkInteger("the map width", mapWidth, 1, Number.MAX_SAFE_INTEGER);
  const height = Math.max(1, Math.round(mapWidth / MAP_ASPECT));
  const known = geodesicMaps.get(sphere) ?? new Map<number, Int32Array>();
  geodesicMaps.set(sphere, known);
  const cached = known.get(mapWidth);
  if (cached !== undefined) {
    return { cells: cached, height, width: mapWidth };
  }
  const cells = new Int32Array(mapWidth * height);
  for (let y = 0; y < height; y++) {
    const latitude = HALF_TURN * HALF - ((y + HALF) / height) * HALF_TURN;
    for (let x = 0; x < mapWidth; x++) {
      const longitude = ((x + HALF) / mapWidth) * FULL_TURN - HALF_TURN;
      const reach = cos(latitude);
      const cell = sphere.cellContaining([
        reach * cos(longitude),
        reach * sin(longitude),
        sin(latitude),
      ]);
      if (cell === undefined) {
        throw new RangeError("a sphere has no cell for a point on it");
      }
      cells[y * mapWidth + x] = cell;
    }
  }
  known.set(mapWidth, cells);

  return { cells, height, width: mapWidth };
}

/**
 * The number of cells along each axis of a cubic lattice, which tells an interface how many axes a slice can choose from.
 * @param space - The space.
 * @returns The sizes in axis order, or an empty list for a space that is not a cubic lattice.
 */
export function axisSizes(space: Space): number[] {
  return isCubic(space) ? space.axes.map((axis) => axis.size) : [];
}

/**
 * The slice shown when nothing else is chosen: the first two axes, cut through the middle of every other axis.
 * @param space - The space.
 * @returns The choice.
 */
export function defaultSlice(space: Space): SliceChoice {
  if (!isCubic(space)) {
    return { axes: [0, 1], fixed: [] };
  }

  return {
    axes: [0, Math.min(1, space.axes.length - 1)],
    fixed: space.axes.map((axis) => Math.floor(axis.size / 2)),
  };
}

/**
 * Chooses which cell each pixel of a two-dimensional picture of a space shows.
 *
 * A cubic lattice of N dimensions shows the plane spanned by two of its axes at fixed coordinates along the others; a one-dimensional lattice is a strip one pixel high. A hexagonal lattice shows its axial grid: pixel (q, r) is the cell with axial coordinates (q, r), so the rows are not shifted by the half cell the true layout shifts them by, and the picture is the lattice sheared into a rectangle. A geodesic sphere shows an equirectangular map, twice as wide as tall, with longitude running left to right from -180 to 180 degrees and latitude from 90 degrees at the top to -90 at the bottom; each pixel shows the cell nearest the point at its centre.
 * @param space - The space.
 * @param choice - The axes and cut of a cubic lattice and the map width of a sphere.
 * @returns The pixel grid.
 * @throws RangeError when a cubic choice names an axis that does not exist, the same axis twice, or a coordinate outside the lattice.
 */
export function sliceLayout(space: Space, choice: SliceChoice): SliceLayout {
  if (isCubic(space)) {
    return cubicLayout(space, choice);
  }
  if (isHex(space)) {
    return hexLayout(space);
  }
  if (space.dimensions === VECTOR_LENGTH) {
    return geodesicLayout(space, choice.mapWidth ?? GEODESIC_MAP_WIDTH);
  }
  throw new RangeError("this space has no known slice");
}

/**
 * Reads a field of an anchored kind through a layout.
 * @param world - The world.
 * @param layout - The pixel grid.
 * @param layer - The kind and the field to read.
 * @returns A slice.
 */
export function readSlice(
  world: Readonly<Pick<World, "read">>,
  layout: SliceLayout,
  layer: LayerField,
): Slice {
  const values = new Float64Array(layout.cells.length);
  for (const [pixel, cell] of layout.cells.entries()) {
    values[pixel] = world.read(layer.kind, cell, layer.field);
  }

  return { ...layout, values };
}

/**
 * Slices a field of an anchored kind: {@link sliceLayout} followed by {@link readSlice}.
 * @param world - The world.
 * @param space - The world's space.
 * @param layer - The kind and the field.
 * @param choice - The slice.
 * @returns The width, height and values.
 */
export function sliceField(
  world: Readonly<Pick<World, "read">>,
  space: Space,
  layer: LayerField,
  choice: SliceChoice,
): Slice {
  return readSlice(world, sliceLayout(space, choice), layer);
}
