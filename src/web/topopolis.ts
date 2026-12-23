import { cos, sin } from "@mearman/motes-wasm";
import type { AgentLayerSpec, SegmentFrame } from "@mearman/motes-wasm";
import type { AgentMarks } from "./agents.ts";
import type { Ray, Vector3 } from "./camera.ts";
import { paletteColour } from "./palettes.ts";
import { sceneStyleOf } from "./scene-scheme.ts";
import type { SceneScheme } from "./scene-scheme.ts";
import type { CutawayMode } from "./volume.ts";

/** Canonical names of the four braided counter-flowing rivers around each topopolis cylinder circumference. */
export const TOPOPOLIS_RIVER_NAMES: readonly string[] = [
  "Arcadia (+s)",
  "Utopia (-s)",
  "Paradise (+s)",
  "Nirvana (-s)",
];

/** Six procedural climate zone bands along each strand. */
export const TOPOPOLIS_CLIMATE_NAMES: readonly string[] = [
  "Boreal",
  "Temperate",
  "Subtropical",
  "Equatorial",
  "Savanna",
  "Highland",
];

/** Discrete 3D cylinder coordinates decoded from a cell index within a {@link SegmentFrame}. */
export interface TopopolisCellCoords {
  readonly axial: number;
  readonly circ: number;
  readonly shell: number;
}

/** Curved 3D triangle and line mesh for one topopolis segment in Exterior, Cutaway, or Interior view. */
export interface TopopolisMesh {
  /** Three XYZ coordinates per vertex for surface, mountain end rings, and central baffle triangles. */
  readonly positions: Float32Array;
  /** Index into `SegmentFrame.values` for each triangle vertex. */
  readonly cells: Uint32Array;
  /** Rim factor per vertex (`0` interior/center, `1` tile border) matching the globe rim shader. */
  readonly rims: Float32Array;
  /** XYZ coordinates for structural overlays (4 axial stays, iris diaphragms, central baffle, river arrows). */
  readonly structurePositions: Float32Array;
  /** RGBA bytes matching {@link structurePositions}. */
  readonly structureColours: Uint8Array;
}

const TUBE_HALF_LEN = 0.66;
const TUBE_RADIUS = 0.36;
const BAFFLE_RADIUS = 0.075;
const MOUNTAIN_INWARD = 0.085;
const STAY_RADIUS = 0.39;
const CURVE_SAG = 0.055;
const FULL_TURN = 2 * Math.PI;
const HALF = 0.5;
const XYZ = 3;
const OPAQUE = 255;
const RIVER_COUNT = 4;
const CUTAWAY_HIDE_END = 5;
const INTERIOR_HIDE_END = 8;
const TRIANGLE_VERTICES = 6;
const BITS_PER_BYTE = 8;
const DAY_THRESHOLD = 0.5;

type Rgba = readonly [number, number, number, number];

/**
 * A colour from `scene-style.json`.
 * @param channels - Red, green, blue, and alpha bytes.
 * @returns The colour.
 */
function colourOf(channels: readonly number[]): Rgba {
  const [red = 0, green = 0, blue = 0, alpha = OPAQUE] = channels;

  return [red, green, blue, alpha];
}

/** The colours of a topopolis segment's structure in one scheme. */
interface TopopolisPalette {
  readonly stay: Rgba;
  readonly diaphragm: Rgba;
  readonly baffleDay: Rgba;
  readonly baffleNight: Rgba;
  readonly riverPositive: Rgba;
  readonly riverNegative: Rgba;
}

/**
 * The palette of a scheme.
 * @param scheme - The colour scheme.
 * @returns Its colours.
 */
function paletteOf(scheme: SceneScheme): TopopolisPalette {
  const style = sceneStyleOf(scheme).topopolis;

  return {
    baffleDay: colourOf(style.baffleDay),
    baffleNight: colourOf(style.baffleNight),
    diaphragm: colourOf(style.diaphragm),
    riverNegative: colourOf(style.riverNegative),
    riverPositive: colourOf(style.riverPositive),
    stay: colourOf(style.stay),
  };
}

const PALETTES: Readonly<Record<SceneScheme, TopopolisPalette>> = {
  dark: paletteOf("dark"),
  light: paletteOf("light"),
};
const RIVER_POS_START = 0.2;
const RIVER_POS_END = 0.8;
const RIVER_INSET = 0.02;
const BAFFLE_RIM = 0.4;
const SHELL_MIDDLE = 0.5;
const SHELL_TOP = 1.5;
const MARK_INSET = 0.015;
const DEFAULT_SIZE_RANGE = [SHELL_MIDDLE, SHELL_TOP] as const;
const RING_SEGMENTS = 24;

/** Parallel buffers that a triangle mesh is appended to. */
interface MeshSink {
  readonly cells: number[];
  readonly positions: number[];
  readonly rims: number[];
}

/** Parallel buffers that coloured line segments are appended to. */
interface LineSink {
  readonly colours: number[];
  readonly positions: number[];
}

function visibleCircumferenceSector(
  circ: number,
  circCells: number,
  cutaway: CutawayMode,
): boolean {
  if (cutaway === "exterior") {
    return true;
  }
  const hiddenMax = cutaway === "cutaway" ? CUTAWAY_HIDE_END : INTERIOR_HIDE_END;

  return circ >= Math.min(hiddenMax, circCells - 1);
}

/**
 * Decodes local `[axial, circ, shell]` indices from a flat cell index inside a {@link SegmentFrame}.
 * @param cell - Flat index into `SegmentFrame.values`.
 * @param frame - The segment frame.
 * @returns The discrete axial, circumferential, and radial coordinates.
 */
export function topopolisCellCoords(cell: number, frame: SegmentFrame): TopopolisCellCoords {
  const stride = frame.circCells * frame.radialShells;
  const axial = Math.floor(cell / stride);
  const rem = cell % stride;
  const circ = Math.floor(rem / frame.radialShells);
  const shell = rem % frame.radialShells;

  return { axial, circ, shell };
}

/**
 * Computes a deterministic 3D point on the gently curved topopolis cylinder wall.
 * @param u - Normalized axial position in `[0, 1]`.
 * @param theta - Circumferential angle in `[0, 2π)`.
 * @param radius - Radial distance from the curved centerline.
 * @returns Scene coordinate `[x, y, z]`.
 */
export function topopolisCylinderPoint(u: number, theta: number, radius: number): Vector3 {
  const x = (u - HALF) * 2 * TUBE_HALF_LEN;
  const centerY = CURVE_SAG * sin(u * Math.PI) - CURVE_SAG * HALF;

  return [x, centerY + radius * sin(theta), radius * cos(theta)];
}

function appendQuad(
  sink: MeshSink,
  quad: readonly [Vector3, Vector3, Vector3, Vector3],
  cellIndex: number,
  rimValue: number,
): void {
  const [p00, p10, p11, p01] = quad;
  sink.positions.push(...p00, ...p10, ...p11, ...p00, ...p11, ...p01);
  for (let i = 0; i < TRIANGLE_VERTICES; i++) {
    sink.cells.push(cellIndex);
    sink.rims.push(i === 0 ? 0 : rimValue);
  }
}

function appendLine(sink: LineSink, a: Vector3, b: Vector3, colour: Rgba): void {
  sink.positions.push(...a, ...b);
  sink.colours.push(...colour, ...colour);
}

function appendStructure(
  sink: LineSink,
  frame: SegmentFrame,
  cutaway: CutawayMode,
  palette: TopopolisPalette,
): void {
  // The baffle lights a segment by day, and a model without days is lit throughout.
  const night = frame.dayPhase !== undefined && frame.dayPhase <= DAY_THRESHOLD;
  const baffleColour = night ? palette.baffleNight : palette.baffleDay;
  appendLine(sink, topopolisCylinderPoint(0, 0, 0), topopolisCylinderPoint(1, 0, 0), baffleColour);
  // Four structural axial stays running along quadrants.
  for (let quad = 0; quad < RIVER_COUNT; quad++) {
    const theta = (quad * FULL_TURN) / RIVER_COUNT;
    appendLine(
      sink,
      topopolisCylinderPoint(0, theta, STAY_RADIUS),
      topopolisCylinderPoint(1, theta, STAY_RADIUS),
      palette.stay,
    );
    const riverAngle = ((quad * 2 + 1) * FULL_TURN) / (RIVER_COUNT * 2);
    const isPositive = quad % 2 === 0;
    const riverColour = isPositive ? palette.riverPositive : palette.riverNegative;
    const uStart = isPositive ? RIVER_POS_START : RIVER_POS_END;
    const uEnd = isPositive ? RIVER_POS_END : RIVER_POS_START;
    appendLine(
      sink,
      topopolisCylinderPoint(uStart, riverAngle, TUBE_RADIUS - RIVER_INSET),
      topopolisCylinderPoint(uEnd, riverAngle, TUBE_RADIUS - RIVER_INSET),
      riverColour,
    );
  }
  // Iris diaphragm rings at hollow boundary mountain ends.
  for (const endU of [0, 1]) {
    const radius = cutaway === "exterior" ? STAY_RADIUS : TUBE_RADIUS - MOUNTAIN_INWARD;
    for (let step = 0; step < RING_SEGMENTS; step++) {
      const a0 = (step * FULL_TURN) / RING_SEGMENTS;
      const a1 = ((step + 1) * FULL_TURN) / RING_SEGMENTS;
      appendLine(
        sink,
        topopolisCylinderPoint(endU, a0, radius),
        topopolisCylinderPoint(endU, a1, radius),
        palette.diaphragm,
      );
    }
  }
}

/**
 * Builds the 3D curved topopolis segment mesh and structural overlays from a pure {@link SegmentFrame}.
 * @param frame - The segment snapshot.
 * @param cutaway - Exterior shell, cutaway section, or open interior mode.
 * @param scheme - The colour scheme the structure's lines are coloured for, so they stand out from its stage.
 * @returns Mesh buffers indexed into `frame.values`.
 */
export function buildTopopolisMesh(
  frame: SegmentFrame,
  cutaway: CutawayMode,
  scheme: SceneScheme,
): TopopolisMesh {
  const { axialCells, circCells, radialShells } = frame;
  const positions: number[] = [];
  const cells: number[] = [];
  const rims: number[] = [];
  const mesh: MeshSink = { cells, positions, rims };

  for (let axial = 0; axial < axialCells; axial++) {
    const u0 = axial / axialCells;
    const u1 = (axial + 1) / axialCells;
    const isBoundary = axial === 0 || axial === axialCells - 1;
    const radius =
      cutaway !== "exterior" && isBoundary ? TUBE_RADIUS - MOUNTAIN_INWARD : TUBE_RADIUS;

    for (let circ = 0; circ < circCells; circ++) {
      if (!visibleCircumferenceSector(circ, circCells, cutaway)) {
        continue;
      }
      const t0 = (circ * FULL_TURN) / circCells;
      const t1 = ((circ + 1) * FULL_TURN) / circCells;
      const cellIndex = (axial * circCells + circ) * radialShells;
      appendQuad(
        mesh,
        [
          topopolisCylinderPoint(u0, t0, radius),
          topopolisCylinderPoint(u1, t0, radius),
          topopolisCylinderPoint(u1, t1, radius),
          topopolisCylinderPoint(u0, t1, radius),
        ],
        cellIndex,
        1,
      );

      if (cutaway !== "exterior" && radialShells > 2) {
        const baffleCell = cellIndex + 2;
        appendQuad(
          mesh,
          [
            topopolisCylinderPoint(u0, t0, BAFFLE_RADIUS),
            topopolisCylinderPoint(u1, t0, BAFFLE_RADIUS),
            topopolisCylinderPoint(u1, t1, BAFFLE_RADIUS),
            topopolisCylinderPoint(u0, t1, BAFFLE_RADIUS),
          ],
          baffleCell,
          BAFFLE_RIM,
        );
      }
    }
  }

  const structurePositions: number[] = [];
  const structureColours: number[] = [];
  appendStructure(
    { colours: structureColours, positions: structurePositions },
    frame,
    cutaway,
    PALETTES[scheme],
  );

  return {
    cells: Uint32Array.from(cells),
    positions: Float32Array.from(positions),
    rims: Float32Array.from(rims),
    structureColours: Uint8Array.from(structureColours),
    structurePositions: Float32Array.from(structurePositions),
  };
}

function packRgb(rgb: readonly [number, number, number]): number {
  return (rgb[0] << (BITS_PER_BYTE * 2)) | (rgb[1] << BITS_PER_BYTE) | rgb[2];
}

function agentColour(spec: AgentLayerSpec, value: number, low: number, high: number): number {
  if (spec.colour.by === "class") {
    return packRgb(paletteColour("categorical", spec.colour.class / BITS_PER_BYTE));
  }
  const span = high - low;
  const normalised = span <= 0 ? HALF : Math.min(1, Math.max(0, (value - low) / span));

  return packRgb(paletteColour(spec.colour.palette, normalised));
}

function rangeOf(
  values: readonly number[],
  declared: readonly [number, number] | "auto",
): readonly [number, number] {
  if (declared !== "auto") {
    return declared;
  }
  let low = Number.POSITIVE_INFINITY;
  let high = Number.NEGATIVE_INFINITY;
  for (const v of values) {
    if (Number.isFinite(v)) {
      low = Math.min(low, v);
      high = Math.max(high, v);
    }
  }

  return Number.isFinite(low) && Number.isFinite(high) ? [low, high] : [0, 1];
}

/**
 * Where a coordinate of a segment lies among its cells, each one wide from its own index: a cell's centre is its index in the engine, so the cell reaches half a unit either side of it and the last one's far half is not the next segment's.
 * @param coordinate - The coordinate, possibly in another segment of the window.
 * @param cells - How many cells the segment has along it.
 * @returns The place, from 0 up to `cells`, whose whole part is the cell.
 */
export function cellPlace(coordinate: number, cells: number): number {
  return (((coordinate + HALF) % cells) + cells) % cells;
}

/**
 * Projects interior free agents (Quinlans, wildlife, monorail pods, Crew) onto the curved 3D topopolis cylinder.
 * @param frame - The segment frame carrying agent coordinates in `[s_global, circ, shell]`.
 * @param agentLayers - Model's agent layer specs.
 * @param hiddenAgents - Layer indices hidden by the viewer.
 * @param cutaway - Active cutaway mode (agents inside hidden circumference sectors stay omitted cleanly).
 * @returns Layer marks ready for GPU upload.
 */
export function projectTopopolisAgents(
  frame: SegmentFrame,
  agentLayers: readonly AgentLayerSpec[],
  hiddenAgents: readonly number[],
  cutaway: CutawayMode,
): readonly { readonly index: number; readonly marks: AgentMarks }[] {
  const projected: { readonly index: number; readonly marks: AgentMarks }[] = [];

  for (const [specIndex, data] of frame.agents.entries()) {
    const spec = agentLayers[specIndex];
    if (spec === undefined || hiddenAgents.includes(specIndex)) {
      continue;
    }
    const [low, high] =
      spec.colour.by === "field" ? rangeOf(data.colour, spec.colour.range) : [0, 1];
    const [sizeLow, sizeHigh] =
      spec.size === undefined ? DEFAULT_SIZE_RANGE : rangeOf(data.size, spec.size.range);
    const sizeSpan = sizeHigh - sizeLow;
    const xs: number[] = [];
    const ys: number[] = [];
    const zs: number[] = [];
    const colours: number[] = [];
    const sizes: number[] = [];

    for (let slotIndex = 0; slotIndex < data.slots.length; slotIndex++) {
      const base = slotIndex * XYZ;
      const rawAxial = data.positions[base] ?? 0;
      const rawCirc = data.positions[base + 1] ?? 0;
      const rawShell = data.positions[base + 2] ?? 0;
      const axial = cellPlace(rawAxial, frame.axialCells);
      const circ = cellPlace(rawCirc, frame.circCells);
      const circIndex = Math.floor(circ);
      if (!visibleCircumferenceSector(circIndex, frame.circCells, cutaway)) {
        continue;
      }
      const radius =
        rawShell >= SHELL_TOP
          ? BAFFLE_RADIUS
          : rawShell >= SHELL_MIDDLE
            ? STAY_RADIUS
            : TUBE_RADIUS - MARK_INSET;
      const u = axial / frame.axialCells;
      const theta = (circ * FULL_TURN) / frame.circCells;
      const point = topopolisCylinderPoint(u, theta, radius);
      xs.push(point[0]);
      ys.push(point[1]);
      zs.push(point[2]);
      colours.push(agentColour(spec, data.colour[slotIndex] ?? 0, low, high));
      const rawSize = data.size[slotIndex] ?? HALF;
      sizes.push(sizeSpan <= 0 ? HALF : Math.min(1, Math.max(0, (rawSize - sizeLow) / sizeSpan)));
    }
    projected.push({
      index: specIndex,
      marks: {
        colour: Uint32Array.from(colours),
        dx: new Float32Array(0),
        dy: new Float32Array(0),
        dz: new Float32Array(0),
        size: Float32Array.from(sizes),
        total: data.slots.length,
        x: Float32Array.from(xs),
        y: Float32Array.from(ys),
        z: Float32Array.from(zs),
      },
    });
  }

  return projected;
}

function triangleVertex(positions: Float32Array, index: number): Vector3 {
  const offset = index * XYZ;

  return [positions[offset] ?? 0, positions[offset + 1] ?? 0, positions[offset + 2] ?? 0];
}

function intersectRayTriangle(ray: Ray, a: Vector3, b: Vector3, c: Vector3): number | undefined {
  const epsilon = 1e-6;
  const edge1: Vector3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const edge2: Vector3 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const pvec: Vector3 = [
    ray.direction[1] * edge2[2] - ray.direction[2] * edge2[1],
    ray.direction[2] * edge2[0] - ray.direction[0] * edge2[2],
    ray.direction[0] * edge2[1] - ray.direction[1] * edge2[0],
  ];
  const det = edge1[0] * pvec[0] + edge1[1] * pvec[1] + edge1[2] * pvec[2];
  if (Math.abs(det) < epsilon) {
    return undefined;
  }
  const invDet = 1 / det;
  const tvec: Vector3 = [ray.origin[0] - a[0], ray.origin[1] - a[1], ray.origin[2] - a[2]];
  const u = (tvec[0] * pvec[0] + tvec[1] * pvec[1] + tvec[2] * pvec[2]) * invDet;
  if (u < 0 || u > 1) {
    return undefined;
  }
  const qvec: Vector3 = [
    tvec[1] * edge1[2] - tvec[2] * edge1[1],
    tvec[2] * edge1[0] - tvec[0] * edge1[2],
    tvec[0] * edge1[1] - tvec[1] * edge1[0],
  ];
  const v =
    (ray.direction[0] * qvec[0] + ray.direction[1] * qvec[1] + ray.direction[2] * qvec[2]) * invDet;
  if (v < 0 || u + v > 1) {
    return undefined;
  }
  const t = (edge2[0] * qvec[0] + edge2[1] * qvec[1] + edge2[2] * qvec[2]) * invDet;

  return t > 0 ? t : undefined;
}

/**
 * Ray-picks the nearest cell triangle of a rendered {@link TopopolisMesh}.
 * @param ray - Camera pick ray in scene space.
 * @param mesh - The topopolis mesh.
 * @returns Flat cell index inside `SegmentFrame.values`, or `undefined` when missed.
 */
export function pickTopopolisCell(ray: Ray, mesh: TopopolisMesh): number | undefined {
  let nearestT = Number.POSITIVE_INFINITY;
  let picked: number | undefined;
  const vertexCount = mesh.cells.length;
  for (let vertex = 0; vertex + 2 < vertexCount; vertex += XYZ) {
    const t = intersectRayTriangle(
      ray,
      triangleVertex(mesh.positions, vertex),
      triangleVertex(mesh.positions, vertex + 1),
      triangleVertex(mesh.positions, vertex + 2),
    );
    if (t !== undefined && t < nearestT) {
      nearestT = t;
      picked = mesh.cells[vertex];
    }
  }

  return picked;
}
