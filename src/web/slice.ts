import { cos, sin } from "@mearman/motes-wasm";
import type {
  Cell,
  ContinuousAxisSummary,
  ContinuousSpace,
  CubicLattice,
  HexLattice,
  LayerData,
  ModelWorld,
  Space,
  World,
} from "@mearman/motes-wasm";
import type { ViewSelection } from "./protocol.ts";

/**
 * Which two dimensions of a space to show and where to cut through the others.
 */
export interface SliceChoice {
  /** The cubic axes drawn horizontally and vertically, as indices into the lattice's axes. Ignored for a one-dimensional lattice, which is drawn as a strip, and for hexagonal, geodesic, and topopolis spaces, whose projections are fixed. */
  readonly axes: readonly [number, number];
  /** One integer coordinate per lattice axis, giving the position of the cut along every axis that is not drawn. The entries at the drawn axes are ignored. Ignored for non-cubic spaces. */
  readonly fixed: readonly number[];
  /** The width in pixels of the equirectangular map of a geodesic sphere, which is twice as wide as it is tall. Defaults to {@link GEODESIC_MAP_WIDTH}. Ignored for other spaces. */
  readonly mapWidth?: number;
  /** Optional segment index for topopolis worlds, overriding `fixed[0]`. */
  readonly segment?: number;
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
  /** Segment index projected when slicing a multi-scale topopolis world. */
  readonly segment?: number;
}

/**
 * A field read through a layout.
 */
export interface Slice extends SliceLayout {
  /** The field's value at each pixel's cell, in the order of `cells`. */
  readonly values: Float64Array;
}

/**
 * The field a slice reads: of an anchored kind, or for a registered model's world of a free kind too.
 */
export interface LayerField {
  /** The kind's name. */
  readonly kind: string;
  /** The field's name. */
  readonly field: string;
}

/** The width of a geodesic sphere's map unless a choice says otherwise. */
export const GEODESIC_MAP_WIDTH = 128;

/** What a slice is drawn from: a space a world was built in, or a registered model's world, which knows its own space. */
export type Sliceable = ModelWorld | Space;

const HALF = 0.5;
const FULL_TURN = 2 * Math.PI;
const HALF_TURN = Math.PI;
const MAP_ASPECT = 2;
const SPHERE_DIMENSIONS = 3;

/** How a space is laid out as a picture: a lattice by its axes, a hexagonal lattice by its axial grid, a sphere by an equirectangular map, a topopolis segment as its unwrapped four-river grid, and a space of cells with one coordinate and no axes (a network) as a strip in cell order. */
type Shape =
  | { readonly kind: "hex"; readonly lattice: HexLattice }
  | {
      readonly kind: "lattice";
      readonly sizes: readonly number[];
      readonly cellAt: (coordinates: readonly number[]) => Cell | undefined;
    }
  | {
      readonly kind: "sphere";
      /** What the map is cached under: the space or the model's world. */
      readonly source: Sliceable;
      readonly cellContaining: (point: readonly number[]) => Cell | undefined;
    }
  | { readonly kind: "strip"; readonly cellCount: number }
  | { readonly kind: "topopolis"; readonly segments: number; readonly world: ModelWorld };

/** The bins of a continuous space along each axis and the bin at integer bin coordinates, which a slice and a box lay out as a lattice's cells. */
interface BinGrid {
  readonly sizes: readonly number[];
  readonly cellAt: (coordinates: readonly number[]) => Cell | undefined;
}

const FLOAT_BYTES = 8;
/** One unit in the last place of a double's bits. */
const ONE_ULP = 1n;

/**
 * The largest double below a positive finite one.
 * @param value - The double.
 * @returns The next double down.
 */
function nextDown(value: number): number {
  const view = new DataView(new ArrayBuffer(FLOAT_BYTES));
  view.setFloat64(0, value);
  view.setBigUint64(0, view.getBigUint64(0) - ONE_ULP);

  return view.getFloat64(0);
}

/**
 * The bins of a continuous space's axes and the bin at given bin coordinates, as the engine numbers them: along each axis the bin of the largest coordinate below the extent is the last one, and the first axis varies fastest.
 * @param axes - The axes.
 * @param bin - The side of a bin.
 * @returns The grid.
 */
export function binGrid(axes: readonly ContinuousAxisSummary[], bin: number): BinGrid {
  const sizes = axes.map((axis) => Math.floor(nextDown(axis.extent) / bin) + 1);

  return {
    cellAt: (coordinates) => {
      let cell = 0;
      let stride = 1;
      for (const [axis, size] of sizes.entries()) {
        const index = coordinates[axis];
        if (index === undefined || !Number.isInteger(index) || index < 0 || index >= size) {
          return undefined;
        }
        cell += index * stride;
        stride *= size;
      }

      return cell;
    },
    sizes,
  };
}

/**
 * The bin grid of a continuous space or of a model's world built on one.
 * @param source - The space, or a registered model's world.
 * @returns The grid, or `undefined` for a space that is not continuous.
 */
export function continuousGrid(source: Sliceable): BinGrid | undefined {
  if (isModelWorld(source)) {
    const { spaceKind } = source.space();

    return spaceKind.kind === "continuous" ? binGrid(spaceKind.axes, spaceKind.bin) : undefined;
  }

  return isContinuous(source) ? binGrid(source.axes, source.bin) : undefined;
}

function isContinuous(space: Space): space is ContinuousSpace {
  return "bin" in space && "foldPoint" in space;
}

function isModelWorld(source: Sliceable): source is ModelWorld {
  return "layerData" in source;
}

function isCubic(space: Space): space is CubicLattice {
  return "axes" in space && "cellAt" in space && "coordinatesOf" in space;
}

function isHex(space: Space): space is HexLattice {
  return !("axes" in space) && "cellAt" in space && "coordinatesOf" in space;
}

/**
 * An entry of a typed array the caller indexes within its length.
 * @param values - The array.
 * @param index - The index.
 * @returns The entry.
 * @throws RangeError when the index is outside the array, which would be a broken invariant of the caller.
 */
function entry(values: Readonly<Float64Array> | Readonly<Uint32Array>, index: number): number {
  const value = values[index];
  if (value === undefined) {
    throw new RangeError(`no entry ${String(index)} in an array of ${String(values.length)}`);
  }

  return value;
}

function noSlice(): RangeError {
  return new RangeError("this space has no known slice");
}

function modelShape(world: ModelWorld): Shape {
  const { axisSizes: sizes, cellCount, dimensions, spaceKind } = world.space();
  // Before the guesses from the number of coordinates below: a continuous space of three dimensions is not a sphere.
  if (spaceKind.kind === "continuous") {
    const grid = binGrid(spaceKind.axes, spaceKind.bin);

    return { cellAt: grid.cellAt, kind: "lattice", sizes: grid.sizes };
  }
  if (spaceKind.kind === "topopolis" || spaceKind.kind === "orbitalSystem") {
    const segments =
      spaceKind.kind === "topopolis" ? spaceKind.segments : Math.max(1, sizes[0] ?? 1);

    return { kind: "topopolis", segments, world };
  }
  if (sizes.length > 0) {
    // A lattice cell's centre is its integer coordinates, so the cell containing the coordinates is the cell at them.
    return {
      cellAt: (coordinates) => world.cellContaining(coordinates),
      kind: "lattice",
      sizes: [...sizes],
    };
  }
  if (dimensions === SPHERE_DIMENSIONS) {
    return {
      cellContaining: (point) => world.cellContaining(point),
      kind: "sphere",
      source: world,
    };
  }
  if (dimensions === 1 || spaceKind.kind === "network") {
    return { cellCount, kind: "strip" };
  }
  throw noSlice();
}

function shapeOf(source: Sliceable): Shape {
  if (isModelWorld(source)) {
    return modelShape(source);
  }
  if (isCubic(source)) {
    return { cellAt: source.cellAt, kind: "lattice", sizes: source.axes.map((axis) => axis.size) };
  }
  if (isContinuous(source)) {
    const grid = binGrid(source.axes, source.bin);

    return { cellAt: grid.cellAt, kind: "lattice", sizes: grid.sizes };
  }
  if (isHex(source)) {
    return { kind: "hex", lattice: source };
  }
  if (source.dimensions === SPHERE_DIMENSIONS) {
    return { cellContaining: source.cellContaining, kind: "sphere", source };
  }
  if (source.dimensions === 1) {
    return { cellCount: source.cellCount, kind: "strip" };
  }
  throw noSlice();
}

function checkInteger(name: string, value: number, low: number, high: number): void {
  if (!Number.isInteger(value) || value < low || value > high) {
    throw new RangeError(`${name} must be an integer in [${String(low)}, ${String(high)}]`);
  }
}

function stripLayout(cellCount: number): SliceLayout {
  return {
    cells: Int32Array.from({ length: cellCount }, (_, cell) => cell),
    height: 1,
    width: cellCount,
  };
}

function latticeLayout(
  sizes: readonly number[],
  cellAt: (coordinates: readonly number[]) => Cell | undefined,
  choice: SliceChoice,
): SliceLayout {
  const sizeOf = (index: number): number => sizes[index] ?? 1;
  if (sizes.length === 1) {
    return stripLayout(sizeOf(0));
  }
  const [across, down] = choice.axes;
  checkInteger("the horizontal axis", across, 0, sizes.length - 1);
  checkInteger("the vertical axis", down, 0, sizes.length - 1);
  if (across === down) {
    throw new RangeError("a slice needs two different axes");
  }
  if (choice.fixed.length !== sizes.length) {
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
      const cell = cellAt(point);
      if (cell === undefined) {
        throw new RangeError("a slice coordinate fell outside the lattice");
      }
      cells[y * width + x] = cell;
    }
  }

  return { cells, height, width };
}

function hexLayout(lattice: HexLattice): SliceLayout {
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

/** The maps already computed, by what they were drawn from and their width: a sphere's map costs one engine query per pixel, and its cells never change. */
const sphereMaps = new WeakMap<Sliceable, Map<number, Int32Array>>();

function sphereLayout(
  shape: Extract<Shape, { readonly kind: "sphere" }>,
  mapWidth: number,
): SliceLayout {
  checkInteger("the map width", mapWidth, 1, Number.MAX_SAFE_INTEGER);
  const height = Math.max(1, Math.round(mapWidth / MAP_ASPECT));
  const known = sphereMaps.get(shape.source) ?? new Map<number, Int32Array>();
  sphereMaps.set(shape.source, known);
  const cached = known.get(mapWidth);
  if (cached !== undefined) {
    return { cells: cached, height, width: mapWidth };
  }
  const { cellContaining } = shape;
  const cells = new Int32Array(mapWidth * height);
  for (let y = 0; y < height; y++) {
    const latitude = HALF_TURN * HALF - ((y + HALF) / height) * HALF_TURN;
    for (let x = 0; x < mapWidth; x++) {
      const longitude = ((x + HALF) / mapWidth) * FULL_TURN - HALF_TURN;
      const reach = cos(latitude);
      const cell = cellContaining([reach * cos(longitude), reach * sin(longitude), sin(latitude)]);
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
 * The number of cells along each axis of a cubic lattice, or of bins along each axis of a continuous space, which tells an interface how many axes a slice can choose from.
 * @param source - The space, or a registered model's world.
 * @returns The sizes in axis order, or an empty list for a space that is neither.
 */
export function axisSizes(source: Sliceable): number[] {
  const grid = continuousGrid(source);
  if (grid !== undefined) {
    return [...grid.sizes];
  }
  if (isModelWorld(source)) {
    return [...source.space().axisSizes];
  }

  return isCubic(source) ? source.axes.map((axis) => axis.size) : [];
}

/**
 * The slice shown when nothing else is chosen: the first two axes, cut through the middle of every other axis (for a model of three or four dimensions, the plane through its centre). A one-dimensional lattice and a space without axes have axes `[0, 0]`, the view the command line writes for them.
 * @param source - The space, or a registered model's world.
 * @returns The choice.
 */
export function defaultSlice(source: Sliceable): SliceChoice {
  const sizes = axisSizes(source);
  if (sizes.length === 0) {
    return { axes: [0, 0], fixed: [] };
  }

  return {
    axes: [0, Math.min(1, sizes.length - 1)],
    fixed: sizes.map((size) => Math.floor(size / 2)),
  };
}

/** What a system has for a view to show, which `normaliseView` fits a view into. */
export interface ViewBounds {
  /** The number of cells along each lattice axis, or an empty list for a space that is not a lattice. */
  readonly axisSizes: readonly number[];
  /** How many cell layers the model has. */
  readonly layers: number;
  /** How many agent layers the model has. */
  readonly agentLayers: number;
  /** How many segments the model's topopolis has, or `undefined` for a model without one. */
  readonly segments: number | undefined;
}

/**
 * Fits the slice part of a view to the system it is shown on, so a link edited by hand, a link made for another shape of lattice, or a view held while a parameter rebuilt the system with other axes still draws: axes are clamped to the axes that exist and made different, each fixed coordinate is clamped into its axis and a missing one is the middle, an extra one is dropped, a layer past the last is the first, a hidden agent layer the model does not have is dropped, and a topopolis segment is clamped into the segments there are. The three-dimensional view and any other field are left out, for `normaliseWorldView` and the caller.
 * @param view - The view, possibly from a link or made for an earlier build.
 * @param system - What the system has for the view to show.
 * @returns A view that `sliceLayout` accepts.
 */
export function normaliseView(view: ViewSelection, system: ViewBounds): ViewSelection {
  const { agentLayers, axisSizes: sizes, layers, segments } = system;
  const last = Math.max(0, sizes.length - 1);
  const across = Math.min(view.axes[0], last);
  let down = Math.min(view.axes[1], last);
  if (down === across && last > 0) {
    down = (across + 1) % sizes.length;
  }

  return {
    axes: [across, down],
    cells: view.cells,
    ...(view.cutaway === undefined ? {} : { cutaway: view.cutaway }),
    fixed: sizes.map((size, index) =>
      Math.min(size - 1, Math.max(0, view.fixed[index] ?? Math.floor(size / 2))),
    ),
    hiddenAgents: view.hiddenAgents.filter((index) => index < agentLayers),
    layer: view.layer < layers ? view.layer : 0,
    ...(view.segment === undefined ? {} : { segment: fitSegment(view.segment, segments) }),
  };
}

/**
 * A segment a view names, as a whole segment of the topopolis.
 * @param segment - The segment, possibly past the last.
 * @param segments - How many segments the topopolis has, or `undefined` for a model without one, whose views keep the segment a link names and draw nothing of it.
 * @returns The segment, a non-negative integer below `segments` where there are segments.
 */
function fitSegment(segment: number, segments: number | undefined): number {
  const whole = Math.max(0, Math.trunc(segment));

  return segments === undefined ? whole : Math.min(Math.max(0, segments - 1), whole);
}

function topopolisLayout(world: ModelWorld, segments: number, choice: SliceChoice): SliceLayout {
  const requested = choice.segment ?? choice.fixed[0] ?? 0;
  const segment = Math.min(Math.max(0, Math.trunc(requested)), Math.max(0, segments - 1));
  const field = world.layers[0]?.field ?? "water";
  const frame = world.segmentFrame(segment, field);
  if (frame === undefined) {
    throw noSlice();
  }
  const width = frame.circCells;
  const height = frame.axialCells;
  const shells = frame.radialShells;
  const cells = new Int32Array(width * height);
  for (let axial = 0; axial < height; axial++) {
    for (let circ = 0; circ < width; circ++) {
      cells[axial * width + circ] = (axial * width + circ) * shells;
    }
  }

  return { cells, height, segment, width };
}

/**
 * Chooses which cell each pixel of a two-dimensional picture of a space shows.
 *
 * A cubic lattice of N dimensions shows the plane spanned by two of its axes at fixed coordinates along the others; a one-dimensional lattice is a strip one pixel high, and so is a space of cells with one coordinate and no axes (a network), in cell order. A hexagonal lattice shows its axial grid: pixel (q, r) is the cell with axial coordinates (q, r), so the rows are not shifted by the half cell the true layout shifts them by, and the picture is the lattice sheared into a rectangle. A geodesic sphere shows an equirectangular map, twice as wide as tall, with longitude running left to right from -180 to 180 degrees and latitude from 90 degrees at the top to -90 at the bottom; each pixel shows the cell the engine finds containing the point at its centre. A multi-scale topopolis projects one segment (`choice.segment` or `choice.fixed[0]`) as an unwrapped four-river surface grid (`circCells × axialCells`). A registered model's world is laid out by its own space, which it describes; such a space with two coordinates and no axes has no slice.
 * @param source - The space, or a registered model's world.
 * @param choice - The axes and cut of a cubic lattice, segment of a topopolis, and map width of a sphere.
 * @returns The pixel grid.
 * @throws RangeError when a cubic choice names an axis that does not exist, the same axis twice, or a coordinate outside the lattice, or the space has no slice.
 */
export function sliceLayout(source: Sliceable, choice: SliceChoice): SliceLayout {
  const shape = shapeOf(source);
  if (shape.kind === "hex") {
    return hexLayout(shape.lattice);
  }
  if (shape.kind === "lattice") {
    return latticeLayout(shape.sizes, shape.cellAt, choice);
  }
  if (shape.kind === "sphere") {
    return sphereLayout(shape, choice.mapWidth ?? GEODESIC_MAP_WIDTH);
  }
  if (shape.kind === "topopolis") {
    return topopolisLayout(shape.world, shape.segments, choice);
  }

  return stripLayout(shape.cellCount);
}

/**
 * The value of a free kind's field at each cell: the mean over the motes in the cell, and `NaN` for a cell no mote is in, which the palettes draw as background.
 * @param world - The model's world.
 * @param data - The free kind's field.
 * @returns One value per cell.
 */
function freeValues(world: ModelWorld, data: LayerData): Float64Array {
  const { cellCount, dimensions } = world.space();
  const { positions, values } = data;
  const sums = new Float64Array(cellCount);
  const counts = new Uint32Array(cellCount);
  for (const [index, value] of values.entries()) {
    const start = index * dimensions;
    const cell = world.cellContaining(Array.from(positions.subarray(start, start + dimensions)));
    if (cell !== undefined) {
      sums[cell] = entry(sums, cell) + value;
      counts[cell] = entry(counts, cell) + 1;
    }
  }

  return sums.map((sum, cell) => {
    const count = entry(counts, cell);

    return count === 0 ? Number.NaN : sum / count;
  });
}

/**
 * The value of a layer at each cell of a registered model's world.
 * @param world - The model's world.
 * @param layer - The kind and the field.
 * @returns One value per cell.
 */
function cellValues(world: ModelWorld, layer: LayerField): Float64Array {
  const data = world.layerData(layer.kind, layer.field);

  // An anchored kind's slots are every cell in order, so its values are already by cell.
  return data.anchored ? data.values : freeValues(world, data);
}

/**
 * Reads a field through a layout: of an anchored kind of a world, or of any kind of a registered model's world, where a free kind shows at each cell the mean over the motes in it and nothing where it has none. Multi-scale topopolis worlds read via pure `segmentFrame` without materialising sparse 1.8M segments.
 * @param world - The world, or a registered model's world.
 * @param layout - The pixel grid.
 * @param layer - The kind and the field to read.
 * @returns A slice.
 */
export function readSlice(
  world: ModelWorld | Readonly<Pick<World, "read">>,
  layout: SliceLayout,
  layer: LayerField,
): Slice {
  const values = new Float64Array(layout.cells.length);
  if ("layerData" in world) {
    const desc = world.space();
    if (desc.spaceKind.kind === "topopolis" || desc.spaceKind.kind === "orbitalSystem") {
      const seg = layout.segment ?? Math.floor(desc.cellCount / 2);
      const frame = world.segmentFrame(seg, layer.field);
      if (frame !== undefined) {
        for (const [pixel, cell] of layout.cells.entries()) {
          values[pixel] = frame.values[cell] ?? Number.NaN;
        }

        return { ...layout, values };
      }
    }
    const byCell = cellValues(world, layer);
    for (const [pixel, cell] of layout.cells.entries()) {
      values[pixel] = entry(byCell, cell);
    }
  } else {
    for (const [pixel, cell] of layout.cells.entries()) {
      values[pixel] = world.read(layer.kind, cell, layer.field);
    }
  }

  return { ...layout, values };
}

/**
 * Slices a field: {@link sliceLayout} followed by {@link readSlice}.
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

/**
 * Slices a layer of a registered model's world: {@link sliceLayout} followed by {@link readSlice}.
 * @param world - The model's world.
 * @param layer - The kind and the field.
 * @param choice - The slice.
 * @returns The width, height and values.
 */
export function sliceModel(world: ModelWorld, layer: LayerField, choice: SliceChoice): Slice {
  return readSlice(world, sliceLayout(world, choice), layer);
}
