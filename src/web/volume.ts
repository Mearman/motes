import type { LayerSpec, ModelWorld, PaletteName, SpaceKind } from "@mearman/motes-wasm";
import { clampCamera } from "./camera.ts";
import type { OrbitCamera, Ray, Vector3 } from "./camera.ts";
import { colourise, extent } from "./palettes.ts";
import { axisSizes, continuousGrid } from "./slice.ts";
import type { SliceLayout, Sliceable } from "./slice.ts";

/**
 * How a multi-scale topopolis cylinder is sectioned in three dimensions.
 *
 * - `exterior`: closed 360-degree habitat cylinder and mountain end walls.
 * - `cutaway`: upper quadrant opened so the curved four-river interior and central light baffle are visible.
 * - `interior`: open cutaway shell emphasizing radial relief and illuminated central baffle.
 */
export type CutawayMode = "exterior" | "cutaway" | "interior";

/** Every topopolis cutaway mode, in control order. */
export const CUTAWAY_MODES: readonly CutawayMode[] = ["exterior", "cutaway", "interior"];

/**
 * How a space is drawn.
 *
 * - `slice`: the two-dimensional picture of `sliceLayout`: a cut through two lattice axes, a strip, a sphere's equirectangular map, or an unwrapped four-river topopolis slice.
 * - `volume3d`: a lattice of three or more axes drawn as a box of cells over three chosen axes, cut at a coordinate along every other axis.
 * - `volume4d`: the same box on a lattice of four or more axes, with the first held axis offered as a slider that can play through its positions.
 * - `globe`: a geodesic sphere drawn as a sphere of polygons, one per cell.
 * - `orbital`: the hierarchical Eta Leporis orbital overview showing the star, planets, spin-transfer docks, light-speed signals, and three-strand (3, 2) torus-knot megastructure.
 * - `topopolis`: a three-dimensional curved topopolis cylinder showing a focused or previewed segment, its four counter-flowing rivers, hollow mountain walls, diaphragms, central baffle, and stays.
 */
export type ViewMode = "globe" | "orbital" | "slice" | "topopolis" | "volume3d" | "volume4d";

/** Every mode, in the order an interface offers them. */
export const VIEW_MODES: readonly ViewMode[] = [
  "orbital",
  "topopolis",
  "volume4d",
  "volume3d",
  "globe",
  "slice",
];

/** A plane that clips a box: the cells beyond `position` along drawn axis `axis` (0, 1 or 2 of the three drawn) are hidden. */
export interface ClipPlane {
  /** Which of the three drawn axes the plane cuts. */
  readonly axis: number;
  /** The last cell coordinate kept along that axis; cells above it are hidden. */
  readonly position: number;
}

/**
 * How the three-dimensional modes show a system: everything a link needs to reproduce the same picture beyond the slice's own options. The coordinate of every axis that is not drawn, the fourth axis of `volume4d` included, is the view's `fixed` entry for that axis.
 */
export interface WorldView {
  /** The mode. */
  readonly mode: ViewMode;
  /** The three lattice axes drawn across, up and in depth; `[0, 1, 2]` for a space without axes. */
  readonly axes: readonly [number, number, number];
  /** The plane clipping the box, or `undefined` for the whole box. */
  readonly clip: ClipPlane | undefined;
  /** The camera. */
  readonly camera: OrbitCamera;
}

/** What the modes on offer depend on: the lattice's axis sizes (empty for a space without axes), coordinates per point, optional space kind, and whether the world draws the segments of a topopolis. */
export interface SpaceShape {
  /** The cells along each lattice axis, or an empty list. */
  readonly axisSizes: readonly number[];
  /** Coordinates per point. */
  readonly dimensions: number;
  /** The topological kind when known (used to route hierarchical orbital/topopolis worlds). */
  readonly spaceKind?: SpaceKind["kind"] | undefined;
  /** Whether the world gives a frame of each segment of its topopolis, which its `topopolis` and `slice` views draw: a registered model's world projects its segments, a world built from a document projects none, and a space that is not a topopolis has no segments. */
  readonly drawsSegments: boolean;
}

const SPHERE_DIMENSIONS = 3;
const VOLUME_AXES = 3;
const FOUR_AXES = 4;
/** The distance a box is first seen from, in units of its longest side. */
const VOLUME_DISTANCE = 2.2;
/** The distance a unit sphere is first seen from. */
const GLOBE_DISTANCE = 3.2;
/** The distance and angle the Eta Leporis orbital overview opens from. */
const ORBITAL_DISTANCE = 3.4;
const ORBITAL_PITCH = 0.55;
const ORBITAL_YAW = 0.4;
/** The distance and angle a 3D curved topopolis segment cylinder opens from. */
const TOPOPOLIS_DISTANCE = 2.6;
const TOPOPOLIS_PITCH = 0.35;
const TOPOPOLIS_YAW = 0.5;
/** The camera a view opens with: turned a little to the right and looking slightly down, so three faces of a box show. */
const DEFAULT_YAW = 0.6;
const DEFAULT_PITCH = 0.45;
const ORIGIN: Vector3 = [0, 0, 0];

/**
 * The modes a space can be drawn in, the preferred first: hierarchical orbital/topopolis spaces offer `orbital`, then `topopolis` and `slice` where the world draws their segments; a lattice of four or more axes `volume4d` then `volume3d`, of three `volume3d`, a geodesic sphere `globe`; every other space also has its `slice`.
 * @param shape - The space's axis sizes, coordinates per point, optional space kind, and whether the world draws segments.
 * @returns The modes, the default first.
 */
export function viewModes(shape: SpaceShape): readonly ViewMode[] {
  if (shape.spaceKind === "topopolis" || shape.spaceKind === "orbitalSystem") {
    return shape.drawsSegments ? ["orbital", "topopolis", "slice"] : ["orbital"];
  }
  const axes = shape.axisSizes.length;
  if (axes >= FOUR_AXES) {
    return ["volume4d", "volume3d", "slice"];
  }
  if (axes === VOLUME_AXES) {
    return ["volume3d", "slice"];
  }
  if (axes === 0 && shape.dimensions === SPHERE_DIMENSIONS) {
    return ["globe", "slice"];
  }

  return ["slice"];
}

/**
 * Whether a world gives frames of the segments of its topopolis. A segment is drawn through a layer, so a world with no layer draws none; a registered model's world projects every segment alike, so segment 0 stands for them all; a world built from a document gives no frame of any.
 * @param world - A model's world whose space is a topopolis or an orbital system.
 * @returns Whether its segments can be drawn.
 */
function drawsSegments(world: ModelWorld): boolean {
  const [layer] = world.layers;

  return layer !== undefined && world.segmentFrame(0, layer.field) !== undefined;
}

/**
 * The shape of a space or a model's world.
 * @param source - The space, or a registered model's world.
 * @returns Its axis sizes, coordinates per point, space kind, and whether it draws the segments of a topopolis.
 */
export function spaceShape(source: Sliceable): SpaceShape {
  if (!("layerData" in source)) {
    return {
      axisSizes: axisSizes(source),
      dimensions: source.dimensions,
      drawsSegments: false,
      spaceKind: source.kind().kind,
    };
  }
  const { dimensions, spaceKind } = source.space();
  const hierarchical = spaceKind.kind === "topopolis" || spaceKind.kind === "orbitalSystem";

  return {
    axisSizes: axisSizes(source),
    dimensions,
    drawsSegments: hierarchical && drawsSegments(source),
    spaceKind: spaceKind.kind,
  };
}

/**
 * The camera a mode opens with.
 * @param mode - The mode.
 * @returns The camera.
 */
export function defaultCamera(mode: ViewMode): OrbitCamera {
  if (mode === "orbital") {
    return { distance: ORBITAL_DISTANCE, pitch: ORBITAL_PITCH, target: ORIGIN, yaw: ORBITAL_YAW };
  }
  if (mode === "topopolis") {
    return {
      distance: TOPOPOLIS_DISTANCE,
      pitch: TOPOPOLIS_PITCH,
      target: ORIGIN,
      yaw: TOPOPOLIS_YAW,
    };
  }

  return {
    distance: mode === "globe" ? GLOBE_DISTANCE : VOLUME_DISTANCE,
    pitch: DEFAULT_PITCH,
    target: ORIGIN,
    yaw: DEFAULT_YAW,
  };
}

/**
 * The three-dimensional view a space opens with: its preferred mode over its first three axes, or `undefined` when its preferred mode is the slice.
 * @param shape - The space's shape.
 * @returns The view, or `undefined`.
 */
export function defaultWorldView(shape: SpaceShape): WorldView | undefined {
  const [mode] = viewModes(shape);
  if (mode === undefined || mode === "slice") {
    return undefined;
  }

  return { axes: [0, 1, 2], camera: defaultCamera(mode), clip: undefined, mode };
}

/**
 * Fits a three-dimensional view to the space it is shown on, so a link edited by hand or made for another shape still draws: a mode the space does not offer becomes the slice (`undefined`), or the space's preferred view where it offers no slice (a topopolis whose segments its world does not draw), as the slice itself does there; the drawn axes are clamped to the lattice and made different, a clip plane is clamped into its axis, and the camera into its limits.
 * @param view - The view, possibly from a link, or `undefined` for the slice.
 * @param shape - The space's shape.
 * @returns A view the renderers accept, or `undefined` for the slice.
 */
export function normaliseWorldView(
  view: WorldView | undefined,
  shape: SpaceShape,
): WorldView | undefined {
  const modes = viewModes(shape);
  if (view === undefined || view.mode === "slice" || !modes.includes(view.mode)) {
    return modes.includes("slice") ? undefined : defaultWorldView(shape);
  }
  if (view.mode === "orbital" || view.mode === "topopolis") {
    return { axes: [0, 1, 2], camera: clampCamera(view.camera), clip: undefined, mode: view.mode };
  }
  const sizes = shape.axisSizes;
  const axes: [number, number, number] = [0, 1, 2];
  if (sizes.length >= VOLUME_AXES) {
    const taken = new Set<number>();
    for (const [index, wanted] of view.axes.entries()) {
      let axis = Math.min(Math.max(0, wanted), sizes.length - 1);
      while (taken.has(axis)) {
        axis = (axis + 1) % sizes.length;
      }
      taken.add(axis);
      axes[index] = axis;
    }
  }
  let clip: ClipPlane | undefined;
  if (view.clip !== undefined && sizes.length >= VOLUME_AXES) {
    const axis = Math.min(Math.max(0, view.clip.axis), VOLUME_AXES - 1);
    const size = sizes[axes[axis] ?? 0] ?? 1;
    clip = { axis, position: Math.min(size - 1, Math.max(0, view.clip.position)) };
  }

  return { axes, camera: clampCamera(view.camera), clip, mode: view.mode };
}

/**
 * A box of cells: which cell each position of a three-dimensional grid shows. It is also a {@link SliceLayout} of `width` by `height * depth` (the box's horizontal layers stacked), so `readSlice` reads values through it.
 */
export interface VolumeLayout extends SliceLayout {
  /** The cells along the box's three axes, across, up and in depth. */
  readonly size: readonly [number, number, number];
}

/**
 * Chooses which cell each position of a box shows: position (x, y, z) is entry `x + nx * (y + ny * z)`, at coordinate x along the first drawn axis, y along the second and z along the third, and the view's `fixed` coordinate along every other axis.
 * @param world - The model's world, whose space is a lattice of three or more axes or a continuous space of three or more dimensions, whose bins are laid out as a lattice's cells.
 * @param axes - The three drawn axes.
 * @param fixed - One coordinate per lattice axis, or bin coordinate per continuous axis; the entries at the drawn axes are ignored.
 * @returns The layout.
 * @throws RangeError when the space has fewer than three axes, the axes are not three different axes of the lattice, or a fixed coordinate is outside its axis.
 */
export function volumeLayout(
  world: ModelWorld,
  axes: readonly [number, number, number],
  fixed: readonly number[],
): VolumeLayout {
  const sizes = axisSizes(world);
  // A continuous space's cells are its bins, found by their bin coordinates; a lattice cell is at its own coordinates.
  const grid = continuousGrid(world);
  const cellAt = (coordinates: readonly number[]): number | undefined =>
    grid === undefined ? world.cellContaining(coordinates) : grid.cellAt(coordinates);
  if (sizes.length < VOLUME_AXES) {
    throw new RangeError("a volume needs a lattice of three or more axes");
  }
  if (new Set(axes).size !== VOLUME_AXES || axes.some((axis) => !(axis in sizes))) {
    throw new RangeError("a volume needs three different axes of the lattice");
  }
  if (fixed.length !== sizes.length) {
    throw new RangeError("a volume needs one fixed coordinate per axis");
  }
  const point = [...fixed];
  for (const [index, value] of fixed.entries()) {
    const size = sizes[index] ?? 0;
    if (!axes.includes(index) && (!Number.isInteger(value) || value < 0 || value >= size)) {
      throw new RangeError(`the fixed coordinate of axis ${String(index)} is outside it`);
    }
  }
  const [a, b, c] = axes;
  const size: [number, number, number] = [sizes[a] ?? 0, sizes[b] ?? 0, sizes[c] ?? 0];
  const [nx, ny, nz] = size;
  const cells = new Int32Array(nx * ny * nz);
  for (let z = 0; z < nz; z++) {
    for (let y = 0; y < ny; y++) {
      for (let x = 0; x < nx; x++) {
        point[a] = x;
        point[b] = y;
        point[c] = z;
        const cell = cellAt(point);
        if (cell === undefined) {
          throw new RangeError("a volume coordinate fell outside the lattice");
        }
        cells[x + nx * (y + ny * z)] = cell;
      }
    }
  }

  return { cells, height: ny * nz, size, width: nx };
}

/**
 * The cells of a sphere, or any space without axes, in their own order: entry `i` shows cell `i`, the layout a globe reads its values through.
 * @param cellCount - The number of cells.
 * @returns A strip of every cell.
 */
export function cellOrderLayout(cellCount: number): SliceLayout {
  return {
    cells: Int32Array.from({ length: cellCount }, (_, cell) => cell),
    height: 1,
    width: cellCount,
  };
}

/** The cells of a box a renderer draws, compacted: the hidden ones are left out, so the work of drawing follows what is visible. The opaque cells come first, then the translucent ones. */
export interface VolumeInstances {
  /** The number of cells drawn. */
  readonly count: number;
  /** How many of them, from the start, are opaque. */
  readonly opaque: number;
  /** Three coordinates (x, y, z within the box) per drawn cell. */
  readonly offsets: Uint16Array;
  /** Four bytes (red, green, blue, alpha) per drawn cell: the layer's palette colour, the colour the legend and the slice show, and the opacity its value gives it. */
  readonly colours: Uint8Array;
  /** The layout entry of each drawn cell, for picking and the inspector. */
  readonly entries: Uint32Array;
}

/** The opacity of a cell just above the low end of its layer's range; it rises linearly to opaque at the high end. */
export const MIN_OPACITY = 0.18;
const CHANNELS = 4;
const ALPHA = 3;
const OPAQUE = 255;

/** The layer facts a box's colours depend on. */
export interface VolumeLayer {
  readonly palette: PaletteName;
  readonly range: LayerSpec["range"];
}

/**
 * Whether a cell of a box survives a clip plane.
 * @param position - The cell's coordinates within the box.
 * @param clip - The plane, or `undefined` for none.
 * @returns Whether the cell is kept.
 */
export function insideClip(position: Vector3, clip: ClipPlane | undefined): boolean {
  return clip === undefined || (position[clip.axis] ?? 0) <= clip.position;
}

/**
 * The cells of a box to draw, with their colour and opacity: transparency follows value, so a cell at the low end of its layer's range (a dead cell, empty ground) or with no value is not drawn, a cell at the high end is opaque, and the cells between fade from {@link MIN_OPACITY}. Cells beyond the clip plane are left out.
 * @param values - The layer's value at each position of the box, in layout order.
 * @param size - The box's cells along its three axes.
 * @param layer - The layer's palette and range.
 * @param clip - The clip plane, or `undefined`.
 * @returns The instances.
 * @throws RangeError when the values do not fill the box.
 */
export function volumeInstances(
  values: ArrayLike<number>,
  size: readonly [number, number, number],
  layer: VolumeLayer,
  clip: ClipPlane | undefined,
): VolumeInstances {
  const [nx, ny, nz] = size;
  if (values.length !== nx * ny * nz) {
    throw new RangeError(
      `a box of ${String(nx * ny * nz)} cells needs as many values, received ${String(values.length)}`,
    );
  }
  const [low, high] = layer.range === "auto" ? extent(values) : layer.range;
  const span = high - low;
  const pixels = colourise(values, layer.range, layer.palette);
  const opaque: number[] = [];
  const translucent: number[] = [];
  const alphaOf = new Uint8Array(values.length);
  for (let index = 0; index < values.length; index++) {
    const value = values[index] ?? Number.NaN;
    if (!Number.isFinite(value)) {
      continue;
    }
    const x = index % nx;
    const y = Math.floor(index / nx) % ny;
    const z = Math.floor(index / (nx * ny));
    if (!insideClip([x, y, z], clip)) {
      continue;
    }
    const normalised = span === 0 ? 1 : Math.min(1, (value - low) / span);
    if (normalised <= 0) {
      continue;
    }
    const opacity = MIN_OPACITY + (1 - MIN_OPACITY) * normalised;
    alphaOf[index] = Math.round(opacity * OPAQUE);
    (alphaOf[index] === OPAQUE ? opaque : translucent).push(index);
  }
  const order = [...opaque, ...translucent];
  const offsets = new Uint16Array(order.length * VOLUME_AXES);
  const colours = new Uint8Array(order.length * CHANNELS);
  for (const [at, index] of order.entries()) {
    offsets[at * VOLUME_AXES] = index % nx;
    offsets[at * VOLUME_AXES + 1] = Math.floor(index / nx) % ny;
    offsets[at * VOLUME_AXES + 2] = Math.floor(index / (nx * ny));
    colours.set(pixels.subarray(index * CHANNELS, index * CHANNELS + ALPHA), at * CHANNELS);
    colours[at * CHANNELS + ALPHA] = alphaOf[index] ?? OPAQUE;
  }

  return {
    colours,
    count: order.length,
    entries: Uint32Array.from(order),
    offsets,
    opaque: opaque.length,
  };
}

/** The bytes a renderer uploads per drawn cell of a box: three 16-bit coordinates and four colour bytes. */
export const BYTES_PER_INSTANCE = VOLUME_AXES * Uint16Array.BYTES_PER_ELEMENT + CHANNELS;

/**
 * The scale and offset that place a box in the scene: centred on the origin with its longest side one unit long, its first axis along x, its second up along y and its third along z.
 * @param size - The box's cells along its three axes.
 * @returns The size of one cell in scene units, and the scene position of the box's corner at cell coordinates (0, 0, 0).
 */
export function boxPlacement(size: readonly [number, number, number]): {
  readonly unit: number;
  readonly corner: Vector3;
} {
  const unit = 1 / Math.max(1, ...size);
  const half = 0.5;

  return { corner: [-size[0] * unit * half, -size[1] * unit * half, -size[2] * unit * half], unit };
}

/**
 * The first drawn cell a ray meets in a box, by stepping through the grid cell by cell (Amanatides and Woo's traversal).
 * @param ray - The ray, in scene space.
 * @param size - The box's cells along its three axes.
 * @param drawn - Whether the cell at a layout entry is drawn.
 * @returns The layout entry of the cell hit, or `undefined` when the ray meets none.
 */
export function pickVoxel(
  ray: Ray,
  size: readonly [number, number, number],
  drawn: (entry: number) => boolean,
): number | undefined {
  const { corner, unit } = boxPlacement(size);
  // The ray in grid units, where cell (i, j, k) spans [i, i + 1) along each axis.
  const origin = [0, 1, 2].map((axis) => ((ray.origin[axis] ?? 0) - (corner[axis] ?? 0)) / unit);
  const direction = [ray.direction[0], ray.direction[1], ray.direction[2]];
  let enter = 0;
  let leave = Number.POSITIVE_INFINITY;
  for (let axis = 0; axis < VOLUME_AXES; axis++) {
    const start = origin[axis] ?? 0;
    const step = direction[axis] ?? 0;
    const extentAlong = size[axis] ?? 0;
    if (step === 0) {
      if (start < 0 || start > extentAlong) {
        return undefined;
      }
      continue;
    }
    const near = (0 - start) / step;
    const far = (extentAlong - start) / step;
    enter = Math.max(enter, Math.min(near, far));
    leave = Math.min(leave, Math.max(near, far));
  }
  if (enter > leave) {
    return undefined;
  }
  const nudge = 1e-9;
  const at = (axis: number): number =>
    (origin[axis] ?? 0) + (direction[axis] ?? 0) * (enter + nudge);
  const voxel = [0, 1, 2].map((axis) =>
    Math.min((size[axis] ?? 1) - 1, Math.max(0, Math.floor(at(axis)))),
  );
  const stepOf = direction.map((value) => Math.sign(value));
  const delta = direction.map((value) =>
    value === 0 ? Number.POSITIVE_INFINITY : Math.abs(1 / value),
  );
  const next = [0, 1, 2].map((axis) => {
    const value = direction[axis] ?? 0;
    if (value === 0) {
      return Number.POSITIVE_INFINITY;
    }
    const boundary = (voxel[axis] ?? 0) + (value > 0 ? 1 : 0);

    return (boundary - (origin[axis] ?? 0)) / value;
  });
  const [nx, ny] = size;
  for (;;) {
    const [x = 0, y = 0, z = 0] = voxel;
    const entry = x + nx * (y + ny * z);
    if (drawn(entry)) {
      return entry;
    }
    let axis = 0;
    if ((next[1] ?? 0) < (next[axis] ?? 0)) {
      axis = 1;
    }
    if ((next[2] ?? 0) < (next[axis] ?? 0)) {
      axis = 2;
    }
    voxel[axis] = (voxel[axis] ?? 0) + (stepOf[axis] ?? 0);
    const reached = voxel[axis] ?? 0;
    if (reached < 0 || reached >= (size[axis] ?? 0)) {
      return undefined;
    }
    next[axis] = (next[axis] ?? 0) + (delta[axis] ?? 0);
  }
}

/**
 * The coordinates of a layout entry of a box.
 * @param entry - The entry.
 * @param size - The box's cells along its three axes.
 * @returns x, y and z within the box.
 */
export function boxCoordinates(entry: number, size: readonly [number, number, number]): Vector3 {
  const [nx, ny] = size;

  return [entry % nx, Math.floor(entry / nx) % ny, Math.floor(entry / (nx * ny))];
}
