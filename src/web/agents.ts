import { asin, atan2, cos, sin } from "@mearman/motes-wasm";
import type { AgentData, AgentLayerSpec, OrbitalFrame, SpaceView } from "@mearman/motes-wasm";
import type { Vector3 } from "./camera.ts";
import { orbitalSceneDirection, orbitalScenePoint } from "./orbital.ts";
import { categoricalClassCount, paletteColour } from "./palettes.ts";
import { axisSizes } from "./slice.ts";
import type { SliceChoice, SliceLayout } from "./slice.ts";

/**
 * How the positions of free motes land on the picture of a slice. Each kind matches a layout of `sliceLayout`, so a mote is drawn over the pixels of the cell it is in.
 *
 * - `lattice`: a cubic lattice of two or more axes, drawn through two of them; a mote sits within its cell by its offset from the cell's centre along each drawn axis.
 * - `line`: a one-dimensional lattice, drawn as a strip; the offset along the axis is kept and the mote sits on the strip's middle row.
 * - `sphere`: a geodesic sphere, drawn as an equirectangular map; a mote sits at its own longitude and latitude.
 * - `cells`: any other space with a strip of cells (a network, a star system): a mote sits at the centre of its cell's pixel.
 * - `volume`: a box of a lattice of three or more axes over three drawn axes (`volumeLayout`); a mote sits within its cell by its offset along each drawn axis, in box coordinates where cell (x, y, z) spans [x, x + 1) along each axis.
 * - `globe`: a geodesic sphere drawn as a globe; a mote sits at its own point of the unit sphere.
 * - `orbital`: a star system drawn as its bodies; a mote sits at its own place among them, wherever the bodies are, since each cell is a body that moves while the motes are placed in the space the bodies move through.
 * - `hex`: a hexagonal lattice drawn as its axial grid, `columns` by `rows`; a point of the plane lands at its axial coordinates (q, r) shifted by half a pixel, so the centre of cell (q, r) is the centre of its pixel, and a mote sits within its cell by its offset from the cell's centre in axial coordinates, taken the shorter way round a wrapped axis.
 *
 * On a continuous space `lattice`, `line` and `volume` carry the side of its bins, which are the cells drawn: a mote sits at its own coordinates in units of a bin, so pixel or box cell `i` along an axis spans the coordinates from `i` bins to `i + 1`.
 */
export type AgentPlane =
  | { readonly kind: "cells" }
  | { readonly kind: "globe" }
  | { readonly kind: "orbital" }
  | {
      readonly kind: "volume";
      readonly axes: readonly [number, number, number];
      readonly size: readonly [number, number, number];
      readonly bin?: number;
    }
  | {
      readonly kind: "lattice";
      readonly across: number;
      readonly down: number;
      readonly bin?: number;
    }
  | { readonly kind: "line"; readonly bin?: number }
  | {
      readonly kind: "hex";
      readonly columns: number;
      readonly rows: number;
      readonly wrapQ: boolean;
      readonly wrapR: boolean;
    }
  | { readonly kind: "sphere" };

/** What projecting motes onto a slice needs to know of the space and the picture. */
export interface AgentProjection {
  /** The picture's pixel grid. */
  readonly layout: SliceLayout;
  /** For each cell of the space, the first pixel showing it, or -1 for a cell the slice does not show. */
  readonly pixelOf: Readonly<Int32Array>;
  /** How positions land on the picture. */
  readonly plane: AgentPlane;
  /** Coordinates per point. */
  readonly dimensions: number;
  /** The cell of the space containing a point, `undefined` outside a bounded space. */
  readonly cellContaining: (point: readonly number[]) => number | undefined;
}

/**
 * The marks of one agent layer on a slice, as one typed array per quantity aligned by mark: what a renderer draws in a single pass.
 *
 * On a picture, coordinates are in pixels of the slice's layout, with (0, 0) the top left corner of the picture and the centre of pixel (x, y) at (x + 0.5, y + 0.5), and `z` and `dz` are empty. In a box (`volume`) x, y and z are box coordinates, on a globe they are the point of the unit sphere, and in an orbital view or a segment of a ring they are the point of the scene; the heading is then a unit vector in the same space, and a segment shows none.
 */
export interface AgentMarks {
  /** The horizontal position of each mark. */
  readonly x: Float32Array;
  /** The vertical position of each mark, growing downwards. */
  readonly y: Float32Array;
  /** The colour of each mark as `0xRRGGBB`. */
  readonly colour: Uint32Array;
  /** Each mark's size in [0, 1], 0 the smallest; empty when the layer sizes every mark the same. */
  readonly size: Float32Array;
  /** The horizontal component of each mark's unit heading on the picture; empty when the layer has no heading, and 0 with `dy` 0 for a mote at rest. */
  readonly dx: Float32Array;
  /** The vertical component of each mark's unit heading on the picture, growing downwards. */
  readonly dy: Float32Array;
  /** The depth of each mark in a box, on a globe or in a scene; empty on a picture. */
  readonly z: Float32Array;
  /** The depth component of each mark's unit heading in a box, on a globe or among the bodies of an orbital view; empty elsewhere or for a layer without a heading. */
  readonly dz: Float32Array;
  /** The number of living motes of the kind, shown or not. */
  readonly total: number;
}

/** The levels a continuous palette is cut into for marks, so a renderer fills a bounded number of colours however many marks there are. */
export const MARK_COLOUR_LEVELS = 32;

const HALF = 0.5;
const BITS_PER_CHANNEL = 8;
const RED_SHIFT = BITS_PER_CHANNEL * 2;
const HALF_TURN = Math.PI;
const FULL_TURN = 2 * Math.PI;
/** The square of {@link HEX_COLUMN_SPACING}: hexagons of circumradius 1 side by side have centres the square root of three apart. */
const HEX_COLUMN_SPACING_SQUARED = 3;
/** The distance between the centres of two hexagons side by side along a row of a hexagonal lattice of circumradius 1, which is one pixel across its picture. */
export const HEX_COLUMN_SPACING = Math.sqrt(HEX_COLUMN_SPACING_SQUARED);
/** The distance between two rows of hexagons, which is one pixel down its picture. */
const HEX_ROW_SPACING = 1.5;

/**
 * For each cell, the first pixel of a layout showing it.
 * @param layout - The layout.
 * @param cellCount - The number of cells of the space.
 * @returns One entry per cell, -1 for a cell the layout does not show.
 */
export function pixelsOfCells(layout: SliceLayout, cellCount: number): Int32Array {
  const pixelOf = new Int32Array(cellCount).fill(-1);
  for (const [pixel, cell] of layout.cells.entries()) {
    if (pixelOf[cell] === -1) {
      pixelOf[cell] = pixel;
    }
  }

  return pixelOf;
}

/**
 * How a tier of a model's world lays out free motes on a slice, matching `sliceLayout` for the same tier and choice.
 * @param view - The tier.
 * @param layout - The slice's layout, from `sliceLayout(view, choice)`.
 * @param choice - The slice.
 * @returns The frame.
 */
export function agentProjection(
  view: SpaceView,
  layout: SliceLayout,
  choice: SliceChoice,
): AgentProjection {
  const { cellCount, dimensions, spaceKind } = view.space();
  const sizes = axisSizes(view);
  const bin = spaceKind.kind === "continuous" ? { bin: spaceKind.bin } : {};
  let plane: AgentPlane = { kind: "cells" };
  if (spaceKind.kind === "hex") {
    plane = {
      columns: spaceKind.columns,
      kind: "hex",
      rows: spaceKind.rows,
      wrapQ: spaceKind.wrap_q,
      wrapR: spaceKind.wrap_r,
    };
  } else if (sizes.length === 1) {
    plane = { kind: "line", ...bin };
  } else if (sizes.length > 1) {
    plane = { across: choice.axes[0], down: choice.axes[1], kind: "lattice", ...bin };
  } else if (spaceKind.kind === "geodesic") {
    plane = { kind: "sphere" };
  }

  return {
    cellContaining: (point) => view.cellContaining(point),
    dimensions,
    layout,
    pixelOf: pixelsOfCells(layout, cellCount),
    plane,
  };
}

/**
 * How a tier of a model's world lays out free motes in a box of three of its lattice's axes, matching `volumeLayout` for the same tier and axes: a mote is shown exactly when the cell containing it is in the box, so on four or more axes only motes within half a cell of the held coordinates appear.
 * @param view - The tier.
 * @param layout - The box's layout, from `volumeLayout`.
 * @param axes - The three drawn axes.
 * @returns The frame.
 */
export function agentVolumeProjection(
  view: SpaceView,
  layout: SliceLayout & { readonly size: readonly [number, number, number] },
  axes: readonly [number, number, number],
): AgentProjection {
  const { cellCount, dimensions, spaceKind } = view.space();
  const bin = spaceKind.kind === "continuous" ? { bin: spaceKind.bin } : {};

  return {
    cellContaining: (point) => view.cellContaining(point),
    dimensions,
    layout,
    pixelOf: pixelsOfCells(layout, cellCount),
    plane: { axes, kind: "volume", size: layout.size, ...bin },
  };
}

/**
 * How a tier of a model's world on a geodesic sphere lays out free motes on its globe: every mote at its own point of the sphere.
 * @param view - The tier.
 * @param layout - The cells in their own order, from `cellOrderLayout`.
 * @returns The frame.
 */
export function agentGlobeProjection(view: SpaceView, layout: SliceLayout): AgentProjection {
  const { cellCount, dimensions } = view.space();

  return {
    cellContaining: (point) => view.cellContaining(point),
    dimensions,
    layout,
    pixelOf: pixelsOfCells(layout, cellCount),
    plane: { kind: "globe" },
  };
}

function at(values: ArrayLike<number>, index: number): number {
  const value = values[index];
  if (value === undefined) {
    throw new RangeError(`no entry ${String(index)} in an array of ${String(values.length)}`);
  }

  return value;
}

/** The offset of a coordinate from the centre of the cell containing it: in [-0.5, 0.5), as the engine rounds a coordinate to its cell half up. */
function offsetFromCentre(coordinate: number): number {
  return coordinate - Math.round(coordinate);
}

/**
 * Where a coordinate lies across the cell holding it, from 0 at the cell's low edge to 1 at its high edge: a lattice cell is centred on its integer coordinate, and a bin of a continuous space starts at a whole number of bins.
 * @param coordinate - The coordinate.
 * @param bin - The side of a bin of a continuous space, or `undefined` for a lattice.
 * @returns The fraction.
 */
function acrossCell(coordinate: number, bin: number | undefined): number {
  if (bin === undefined) {
    return HALF + offsetFromCentre(coordinate);
  }
  const bins = coordinate / bin;

  return bins - Math.floor(bins);
}

/** A point on the picture and the two unit directions there along which a heading's components are read, or `undefined` for a mote the slice does not show; in a box or on a globe also the depth and its heading component. */
interface Placed {
  readonly x: number;
  readonly y: number;
  readonly z?: number;
  /** The heading's depth component, in a box or on a globe. */
  readonly deep?: (heading: readonly number[]) => number;
  /** The heading's horizontal component on the picture. */
  readonly across: (heading: readonly number[]) => number;
  /** The heading's vertical component on the picture, growing downwards. */
  readonly down: (heading: readonly number[]) => number;
}

function dot(a: readonly number[], b: readonly number[]): number {
  let total = 0;
  for (const [index, value] of a.entries()) {
    total += value * at(b, index);
  }

  return total;
}

function placeOnSphere(point: readonly number[], frame: AgentProjection): Placed {
  const px = at(point, 0);
  const py = at(point, 1);
  const pz = at(point, 2);
  const reach = Math.sqrt(px * px + py * py + pz * pz);
  const longitude = atan2(py, px);
  const latitude = reach === 0 ? 0 : asin(Math.min(1, Math.max(-1, pz / reach)));
  const { height, width } = frame.layout;
  const east = [-sin(longitude), cos(longitude), 0];
  const north = [-sin(latitude) * cos(longitude), -sin(latitude) * sin(longitude), cos(latitude)];

  return {
    across: (heading) => dot(east, heading),
    down: (heading) => -dot(north, heading),
    x: ((longitude + HALF_TURN) / FULL_TURN) * width,
    y: ((HALF_TURN * HALF - latitude) / HALF_TURN) * height,
  };
}

/**
 * The axial coordinates of a point of the plane a hexagonal lattice tiles, the inverse of the engine's placing of cell (q, r) at x = sqrt(3) (q + r / 2), y = 1.5 r.
 * @param point - The point.
 * @returns The coordinates [q, r], which need not be whole.
 */
function axialOf(point: readonly number[]): readonly [number, number] {
  const r = at(point, 1) / HEX_ROW_SPACING;

  return [at(point, 0) / HEX_COLUMN_SPACING - r * HALF, r];
}

/**
 * Where a point of the plane lands on a hexagonal lattice's picture as it is, unfolded: pixel (q, r) spans axial coordinates q - 1/2 to q + 1/2 and r - 1/2 to r + 1/2, so the engine's pieces of a stroke split at a seam, which end half a cell past the last centre, end on the picture's edge.
 * @param point - The point.
 * @returns The place.
 */
export function hexPixel(point: readonly number[]): PlacedPoint {
  const [q, r] = axialOf(point);

  return { x: q + HALF, y: r + HALF, z: undefined };
}

/**
 * The offset of an axial coordinate from that of the cell holding it, along an axis that may wrap: across the seam of a wrapped axis it is the shorter way round.
 * @param offset - The coordinate less the cell's.
 * @param size - The cells along the axis.
 * @param wrap - Whether the axis wraps.
 * @returns The offset.
 */
function axialOffset(offset: number, size: number, wrap: boolean): number {
  return wrap ? offset - size * Math.round(offset / size) : offset;
}

/**
 * A point of a star system, or a direction in it, as its three coordinates.
 * @param point - The point.
 * @returns The coordinates.
 */
function spatial(point: readonly number[]): readonly [number, number, number] {
  return [at(point, 0), at(point, 1), at(point, 2)];
}

/**
 * Where a mote of a star system lands among the bodies of an orbital view.
 * @param point - The mote's position in astronomical units.
 * @returns The place in the scene.
 */
function placeAmongBodies(point: readonly number[]): Placed {
  const position = spatial(point);
  const [x, y, z] = orbitalScenePoint(position);
  const direction = (heading: readonly number[]): Vector3 =>
    orbitalSceneDirection(position, spatial(heading));

  return {
    across: (heading) => direction(heading)[0],
    deep: (heading) => direction(heading)[2],
    down: (heading) => direction(heading)[1],
    x,
    y,
    z,
  };
}

/**
 * Where a mote lands on the picture.
 * @param point - The mote's position.
 * @param frame - The frame.
 * @returns The place, or `undefined` when the cell the mote is in is not shown by the slice (on a lattice of three or more axes, a mote more than half a cell from the cut).
 */
function place(point: readonly number[], frame: AgentProjection): Placed | undefined {
  if (frame.plane.kind === "orbital") {
    return placeAmongBodies(point);
  }
  const cell = frame.cellContaining(point);
  if (cell === undefined) {
    return undefined;
  }
  const pixel = at(frame.pixelOf, cell);
  if (pixel < 0) {
    return undefined;
  }
  const { plane } = frame;
  if (plane.kind === "sphere") {
    return placeOnSphere(point, frame);
  }
  if (plane.kind === "globe") {
    return {
      across: (heading) => at(heading, 0),
      deep: (heading) => at(heading, 2),
      down: (heading) => at(heading, 1),
      x: at(point, 0),
      y: at(point, 1),
      z: at(point, 2),
    };
  }
  if (plane.kind === "volume") {
    const [a, b, c] = plane.axes;
    const [nx, ny] = plane.size;

    return {
      across: (heading) => at(heading, a),
      deep: (heading) => at(heading, c),
      down: (heading) => at(heading, b),
      x: (pixel % nx) + acrossCell(at(point, a), plane.bin),
      y: (Math.floor(pixel / nx) % ny) + acrossCell(at(point, b), plane.bin),
      z: Math.floor(pixel / (nx * ny)) + acrossCell(at(point, c), plane.bin),
    };
  }
  const { width } = frame.layout;
  const column = pixel % width;
  const row = Math.floor(pixel / width);
  if (plane.kind === "hex") {
    const [q, r] = axialOf(point);

    return {
      across: (heading) => axialOf(heading)[0],
      down: (heading) => axialOf(heading)[1],
      x: column + HALF + axialOffset(q - column, plane.columns, plane.wrapQ),
      y: row + HALF + axialOffset(r - row, plane.rows, plane.wrapR),
    };
  }
  if (plane.kind === "lattice") {
    const { across, down } = plane;

    return {
      across: (heading) => at(heading, across),
      down: (heading) => at(heading, down),
      x: column + acrossCell(at(point, across), plane.bin),
      y: row + acrossCell(at(point, down), plane.bin),
    };
  }
  if (plane.kind === "line") {
    return {
      across: (heading) => at(heading, 0),
      down: () => 0,
      x: column + acrossCell(at(point, 0), plane.bin),
      y: row + HALF,
    };
  }

  return { across: (heading) => at(heading, 0), down: () => 0, x: column + HALF, y: row + HALF };
}

/** Where a point lands on a slice: on the picture, in a box or on a globe, with its depth in the last two. */
export interface PlacedPoint {
  readonly x: number;
  readonly y: number;
  /** The depth in a box or on a globe; `undefined` on a picture. */
  readonly z: number | undefined;
}

/**
 * Where a point of the space lands on a slice, by the rule a mote's position follows.
 * @param point - The point, one coordinate per dimension.
 * @param frame - The slice, from {@link agentProjection}, {@link agentVolumeProjection} or {@link agentGlobeProjection}.
 * @returns The place, or `undefined` when the cell holding the point is not shown.
 */
export function placePoint(
  point: readonly number[],
  frame: AgentProjection,
): PlacedPoint | undefined {
  const placed = place(point, frame);

  return placed === undefined ? undefined : { x: placed.x, y: placed.y, z: placed.z };
}

/**
 * A colour of the categorical palette as `0xRRGGBB`, by its class counted from 0, the classes repeating past the palette's last.
 * @param colourClass - The class.
 * @returns The colour.
 */
export function categoricalColour(colourClass: number): number {
  const classes = categoricalClassCount();

  return packed(paletteColour("categorical", ((colourClass % classes) + HALF) / classes));
}

function packed(rgb: readonly [number, number, number]): number {
  const [red, green, blue] = rgb;

  return (red << RED_SHIFT) | (green << BITS_PER_CHANNEL) | blue;
}

/**
 * The low and high ends of a range over some values: a fixed range as given, and `auto` fitted to the finite values.
 * @param range - The declared range.
 * @param values - The values.
 * @returns The ends, `[0, 1]` for `auto` over no finite value.
 */
function ends(
  range: readonly [number, number] | "auto",
  values: readonly number[],
): [number, number] {
  if (range !== "auto") {
    return [range[0], range[1]];
  }
  const finite = values.filter((value) => Number.isFinite(value));
  if (finite.length === 0) {
    return [0, 1];
  }

  return [Math.min(...finite), Math.max(...finite)];
}

/**
 * The colour of every shown mark.
 * @param spec - The layer.
 * @param values - The colour field of each shown mote; unused for a layer of one class.
 * @param count - The number of shown motes.
 * @returns One packed colour per mark.
 */
function colours(spec: AgentLayerSpec, values: readonly number[], count: number): Uint32Array {
  const classes = categoricalClassCount();
  if (spec.colour.by === "class") {
    return new Uint32Array(count).fill(categoricalColour(spec.colour.class));
  }
  const { palette, range } = spec.colour;
  const [low, high] = ends(range, values);
  const span = high - low;

  return Uint32Array.from(values, (value) => {
    if (palette === "categorical") {
      const cycle = ((Math.round(value - low) % classes) + classes) % classes;

      return packed(paletteColour(palette, (cycle + HALF) / classes));
    }
    const normalised = span === 0 ? HALF : (value - low) / span;
    const level = Math.round(Math.min(1, Math.max(0, normalised)) * MARK_COLOUR_LEVELS);

    return packed(paletteColour(palette, level / MARK_COLOUR_LEVELS));
  });
}

/**
 * Projects the motes of an agent layer onto a slice: the motes in cells the slice shows become marks there, coloured, sized and pointed as the layer declares.
 *
 * On a lattice the rule is the one the cell layer follows: a mote is shown exactly when the cell containing it is a cell of the slice, so on three or more axes only motes within half a cell of the cut plane appear, and a mote across a wrapping edge is drawn in the cell it is in. A sphere shows every mote at its own longitude and latitude. Fitted (`auto`) colour and size ranges are fitted to the shown motes.
 * @param data - The motes, from `ModelWorld.agentData`.
 * @param spec - The layer.
 * @param frame - The slice, from {@link agentProjection}.
 * @returns The marks.
 */
export function projectAgents(
  data: AgentData,
  spec: AgentLayerSpec,
  frame: AgentProjection,
): AgentMarks {
  const { dimensions } = frame;
  const total = data.slots.length;
  const xs: number[] = [];
  const ys: number[] = [];
  const colourValues: number[] = [];
  const sizeValues: number[] = [];
  const dxs: number[] = [];
  const dys: number[] = [];
  const zs: number[] = [];
  const dzs: number[] = [];
  const deep = ["globe", "orbital", "volume"].includes(frame.plane.kind);
  const headed = spec.heading !== undefined;
  for (let index = 0; index < total; index++) {
    const start = index * dimensions;
    const placed = place(Array.from(data.positions.subarray(start, start + dimensions)), frame);
    if (placed === undefined) {
      continue;
    }
    xs.push(placed.x);
    ys.push(placed.y);
    if (deep) {
      zs.push(placed.z ?? 0);
    }
    if (spec.colour.by === "field") {
      colourValues.push(at(data.colour, index));
    }
    if (spec.size !== undefined) {
      sizeValues.push(at(data.size, index));
    }
    if (headed) {
      const heading = Array.from(data.heading.subarray(start, start + dimensions));
      const across = placed.across(heading);
      const down = placed.down(heading);
      const depth = deep && placed.deep !== undefined ? placed.deep(heading) : 0;
      const length = Math.sqrt(across * across + down * down + depth * depth);
      dxs.push(length === 0 ? 0 : across / length);
      dys.push(length === 0 ? 0 : down / length);
      if (deep) {
        dzs.push(length === 0 ? 0 : depth / length);
      }
    }
  }
  let size = new Float32Array(0);
  if (spec.size !== undefined) {
    const [low, high] = ends(spec.size.range, sizeValues);
    const span = high - low;
    size = Float32Array.from(sizeValues, (value) =>
      span === 0 ? HALF : Math.min(1, Math.max(0, (value - low) / span)),
    );
  }

  return {
    colour: colours(spec, colourValues, xs.length),
    dx: Float32Array.from(dxs),
    dy: Float32Array.from(dys),
    dz: Float32Array.from(dzs),
    size,
    total,
    x: Float32Array.from(xs),
    y: Float32Array.from(ys),
    z: Float32Array.from(zs),
  };
}

/** The dimensions of the space a star system's bodies move through. */
const SYSTEM_DIMENSIONS = 3;

/** How an orbital view lays out the motes of a star system: every mote at its own place, on no pixel grid. */
const AMONG_BODIES: AgentProjection = {
  cellContaining: () => undefined,
  dimensions: SYSTEM_DIMENSIONS,
  layout: { cells: new Int32Array(0), height: 0, width: 0 },
  pixelOf: new Int32Array(0),
  plane: { kind: "orbital" },
};

/**
 * Projects the motes of a star system among the bodies of its orbital view, every one at its own place in scene coordinates.
 * @param frame - The orbital frame.
 * @param agentLayers - The model's agent layers.
 * @param hiddenAgents - The indices of the layers left out.
 * @returns The marks of every other layer, by its index: none for a layer whose motes live on another tier.
 */
export function projectOrbitalAgents(
  frame: OrbitalFrame,
  agentLayers: readonly AgentLayerSpec[],
  hiddenAgents: readonly number[],
): readonly { readonly index: number; readonly marks: AgentMarks }[] {
  return agentLayers.flatMap((spec, index) => {
    const motes = frame.agents[index];
    if (motes === undefined) {
      throw new RangeError(`the orbital frame has no agent layer ${String(index)}`);
    }
    if (hiddenAgents.includes(index)) {
      return [];
    }
    const data: AgentData = {
      colour: Float64Array.from(motes.colour),
      heading: Float64Array.from(motes.heading),
      positions: Float64Array.from(motes.positions),
      size: Float64Array.from(motes.size),
      slots: Uint32Array.from(motes.slots),
    };

    return [{ index, marks: projectAgents(data, spec, AMONG_BODIES) }];
  });
}
