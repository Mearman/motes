import { cos, log, sin } from "@mearman/motes-wasm";
import type { OrbitalBodyKind, OrbitalBodySnapshot, OrbitalFrame } from "@mearman/motes-wasm";
import type { Ray, Vector3 } from "./camera.ts";
import { PLANET_ORBITS_AU, sceneStyleOf } from "./scene-scheme.ts";
import type { SceneScheme } from "./scene-scheme.ts";

/** Renderable geometry extracted from an {@link OrbitalFrame}. */
export interface OrbitalScene {
  /** Closed 3D line pairs representing planet orbits and the mined orbital gap. */
  readonly orbitPositions: Float32Array;
  /** Premultiplied RGBA bytes for {@link orbitPositions}. */
  readonly orbitColours: Uint8Array;
  /** 3D line pairs along the 3-strand (3, 2) torus-knot megastructure. */
  readonly knotPositions: Float32Array;
  /** Premultiplied RGBA bytes for {@link knotPositions}. */
  readonly knotColours: Uint8Array;
  /** 3D line pairs representing live physical light-speed signal relays. */
  readonly signalPositions: Float32Array;
  /** Premultiplied RGBA bytes for {@link signalPositions}. */
  readonly signalColours: Uint8Array;
  /** Point sprite coordinates for Eta Leporis, planets, docks, and macro sectors. */
  readonly bodyPositions: Float32Array;
  /** Premultiplied RGBA bytes for {@link bodyPositions}. */
  readonly bodyColours: Uint8Array;
  /** Relative point sprite sizes for {@link bodyPositions}. */
  readonly bodySizes: Float32Array;
  /** Body array index for each rendered point. */
  readonly bodyIndices: Uint32Array;
}

/** Result of ray-picking the 3D Eta Leporis orbital overview. */
export type OrbitalPickHit =
  | { readonly kind: "body"; readonly body: OrbitalBodySnapshot; readonly position: Vector3 }
  | { readonly kind: "segment"; readonly segment: number; readonly position: Vector3 };

type Rgba = readonly [number, number, number, number];

/** Parallel position and colour buffers that line segments are appended to. */
interface LineSink {
  readonly colours: number[];
  readonly positions: number[];
}

const INNER_RADIUS_AU = 1.25;
const INNER_SCENE_SCALE = 0.55;
const OUTER_COMPRESSION = 0.22;
const STRANDS = 3;
const FULL_CIRCLE = 2 * Math.PI;
const ORBIT_SEGMENTS = 64;
const OPAQUE = 255;
const BODY_HIT_RADIUS = 0.065;
const KNOT_HIT_RADIUS = 0.075;
const HIGH_ALERT = 0.5;
const HALF = 0.5;
const LARGE_PLANET_SIZE = 1.4;
const ROCKY_PLANET_SIZE = 0.95;
const STAR_SIZE = 1.7;
const DOCK_SIZE = 1.1;
const FOCUS_SECTOR_SIZE = 1.15;
const DORMANT_SECTOR_SIZE = 0.35;
const ACTIVE_SECTOR_RADIUS_THRESHOLD = 0.025;
const GAP_RING_INDEX = 2;

/**
 * A colour from `scene-style.json`.
 * @param channels - Red, green, blue, and alpha bytes.
 * @returns The colour.
 */
function colourOf(channels: readonly number[]): Rgba {
  const [red = 0, green = 0, blue = 0, alpha = OPAQUE] = channels;

  return [red, green, blue, alpha];
}

/** The colours of an orbital scene in one scheme. */
interface OrbitalPalette {
  readonly star: Rgba;
  readonly rocky: Rgba;
  readonly quinDead: Rgba;
  readonly minedGap: Rgba;
  readonly gasGiant: Rgba;
  readonly dock: Rgba;
  readonly sectorCalm: Rgba;
  readonly sectorAlert: Rgba;
  readonly signal: Rgba;
  readonly orbitRing: Rgba;
  readonly gapRing: Rgba;
  readonly strands: readonly Rgba[];
}

/**
 * The palette of a scheme.
 * @param scheme - The colour scheme.
 * @returns Its colours.
 */
function paletteOf(scheme: SceneScheme): OrbitalPalette {
  const { colours, strandColours } = sceneStyleOf(scheme).orbital;

  return {
    dock: colourOf(colours.dock),
    gapRing: colourOf(colours.gapRing),
    gasGiant: colourOf(colours.gasGiant),
    minedGap: colourOf(colours.minedGap),
    orbitRing: colourOf(colours.orbitRing),
    quinDead: colourOf(colours.quinDead),
    rocky: colourOf(colours.rocky),
    sectorAlert: colourOf(colours.sectorAlert),
    sectorCalm: colourOf(colours.sectorCalm),
    signal: colourOf(colours.signal),
    star: colourOf(colours.star),
    strands: strandColours.map((channels) => colourOf(channels)),
  };
}

const PALETTES: Readonly<Record<SceneScheme, OrbitalPalette>> = {
  dark: paletteOf("dark"),
  light: paletteOf("light"),
};

/**
 * The colour of a body kind that has no appearance of its own.
 * @param kind - The kind.
 * @param palette - The scheme's palette.
 * @returns The colour.
 */
function kindColour(kind: OrbitalBodyKind, palette: OrbitalPalette): Rgba {
  const colours: Readonly<Record<OrbitalBodyKind, Rgba>> = {
    gasGiant: palette.gasGiant,
    rocky: palette.rocky,
    rockyDead: palette.quinDead,
    rockyMined: palette.minedGap,
    spaceDock: palette.dock,
    star: palette.star,
    topopolisSector: palette.sectorCalm,
  };

  return colours[kind];
}

/**
 * Deterministically maps an astronomical coordinate `(x, y, z)` in AU into WebGL2 scene coordinates.
 * Inner system coordinates (`<= 1.25 AU`, including Heaven's River at `1 AU`) preserve true aspect ratio, while outer gas giants are logarithmically compressed so every planet remains framed cleanly.
 * @param posAu - Position `[x, y, z]` in astronomical units.
 * @returns Scene coordinate `[x, y, z]`.
 */
export function orbitalScenePoint(posAu: readonly [number, number, number]): Vector3 {
  const [x, y, z] = posAu;
  const radius = Math.sqrt(x * x + y * y + z * z);
  if (radius === 0) {
    return [0, 0, 0];
  }
  const projectedRadius =
    radius <= INNER_RADIUS_AU
      ? radius * INNER_SCENE_SCALE
      : INNER_RADIUS_AU * INNER_SCENE_SCALE + OUTER_COMPRESSION * log(1 + radius - INNER_RADIUS_AU);
  const scale = projectedRadius / radius;

  // Map orbital XY onto horizontal XZ scene plane so pitch turns orbit nicely over the torus knot.
  return [x * scale, z * scale, y * scale];
}

/**
 * The direction on the scene of a direction in the star system at a place: the derivative of {@link orbitalScenePoint} there, so a heading points where the mark is about to move even where the outer system is compressed.
 * @param posAu - The place `[x, y, z]` in astronomical units.
 * @param heading - The direction there.
 * @returns The scene direction, not of unit length.
 */
export function orbitalSceneDirection(
  posAu: readonly [number, number, number],
  heading: readonly [number, number, number],
): Vector3 {
  const radius = Math.sqrt(dot(posAu, posAu));
  if (radius <= INNER_RADIUS_AU) {
    return [
      heading[0] * INNER_SCENE_SCALE,
      heading[2] * INNER_SCENE_SCALE,
      heading[1] * INNER_SCENE_SCALE,
    ];
  }
  // Across the radius a step is scaled as the radius is, and along it by the slope of the compression.
  const reach = orbitalScenePoint([radius, 0, 0])[0];
  const across = reach / radius;
  const along = OUTER_COMPRESSION / (1 + radius - INNER_RADIUS_AU);
  const outward = (dot(posAu, heading) / (radius * radius)) * (along - across);

  return [
    heading[0] * across + posAu[0] * outward,
    heading[2] * across + posAu[2] * outward,
    heading[1] * across + posAu[1] * outward,
  ];
}

function appendSegment(sink: LineSink, a: Vector3, b: Vector3, colour: Rgba): void {
  sink.positions.push(a[0], a[1], a[2], b[0], b[1], b[2]);
  sink.colours.push(...colour, ...colour);
}

function appendOrbitRings(sink: LineSink, palette: OrbitalPalette): void {
  for (const [ringIndex, radiusAu] of PLANET_ORBITS_AU.entries()) {
    const colour = ringIndex === GAP_RING_INDEX ? palette.gapRing : palette.orbitRing;
    const scaled = orbitalScenePoint([radiusAu, 0, 0])[0];
    for (let step = 0; step < ORBIT_SEGMENTS; step++) {
      const a0 = (step * FULL_CIRCLE) / ORBIT_SEGMENTS;
      const a1 = ((step + 1) * FULL_CIRCLE) / ORBIT_SEGMENTS;
      const p0 = orbitalScenePoint([radiusAu * cos(a0), radiusAu * sin(a0), 0]);
      const p1 = orbitalScenePoint([radiusAu * cos(a1), radiusAu * sin(a1), 0]);
      if (scaled > 0) {
        appendSegment(sink, p0, p1, colour);
      }
    }
  }
}

function bodyAppearance(
  body: OrbitalBodySnapshot,
  palette: OrbitalPalette,
): { readonly rgba: Rgba; readonly size: number } {
  if (body.kind === "star") {
    return { rgba: palette.star, size: STAR_SIZE };
  }
  if (body.kind === "gasGiant") {
    return { rgba: palette.gasGiant, size: LARGE_PLANET_SIZE };
  }
  if (body.kind === "spaceDock") {
    return { rgba: palette.dock, size: DOCK_SIZE };
  }
  if (body.kind === "topopolisSector") {
    const rgba =
      body.alert !== undefined && body.alert > HIGH_ALERT
        ? palette.sectorAlert
        : palette.sectorCalm;
    const size =
      body.radiusVis > ACTIVE_SECTOR_RADIUS_THRESHOLD ? FOCUS_SECTOR_SIZE : DORMANT_SECTOR_SIZE;

    return { rgba, size };
  }

  return { rgba: kindColour(body.kind, palette), size: ROCKY_PLANET_SIZE };
}

/**
 * Builds deterministic orbital lines, torus-knot centerline segments, light-speed signal rays, and celestial point sprites from a pure {@link OrbitalFrame}.
 * @param frame - The Tier 0 orbital snapshot.
 * @param scheme - The colour scheme the lines and sprites are coloured for, so they stand out from its stage.
 * @returns Renderable scene geometry.
 */
export function buildOrbitalScene(frame: OrbitalFrame, scheme: SceneScheme): OrbitalScene {
  const palette = PALETTES[scheme];
  const orbitPositions: number[] = [];
  const orbitColours: number[] = [];
  appendOrbitRings({ colours: orbitColours, positions: orbitPositions }, palette);

  const knotPositions: number[] = [];
  const knotColours: number[] = [];
  const samples = frame.knotCenterline;
  for (let index = 0; index < samples.length; index++) {
    const current = samples[index];
    const next = samples[(index + 1) % samples.length];
    if (current !== undefined && next !== undefined) {
      const strand = Math.floor((index * STRANDS) / samples.length) % STRANDS;
      const colour = palette.strands[strand] ?? palette.sectorCalm;
      appendSegment(
        { colours: knotColours, positions: knotPositions },
        orbitalScenePoint(current),
        orbitalScenePoint(next),
        colour,
      );
    }
  }

  const signalPositions: number[] = [];
  const signalColours: number[] = [];
  for (const signal of frame.lightSignals) {
    appendSegment(
      { colours: signalColours, positions: signalPositions },
      orbitalScenePoint(signal.fromAu),
      orbitalScenePoint(signal.toAu),
      palette.signal,
    );
  }

  const bodyPositions: number[] = [];
  const bodyColours: number[] = [];
  const bodySizes: number[] = [];
  const bodyIndices: number[] = [];
  for (const [index, body] of frame.bodies.entries()) {
    const point = orbitalScenePoint(body.posAu);
    const { rgba, size } = bodyAppearance(body, palette);
    bodyPositions.push(...point);
    bodyColours.push(...rgba);
    bodySizes.push(size);
    bodyIndices.push(index);
  }

  return {
    bodyColours: Uint8Array.from(bodyColours),
    bodyIndices: Uint32Array.from(bodyIndices),
    bodyPositions: Float32Array.from(bodyPositions),
    bodySizes: Float32Array.from(bodySizes),
    knotColours: Uint8Array.from(knotColours),
    knotPositions: Float32Array.from(knotPositions),
    orbitColours: Uint8Array.from(orbitColours),
    orbitPositions: Float32Array.from(orbitPositions),
    signalColours: Uint8Array.from(signalColours),
    signalPositions: Float32Array.from(signalPositions),
  };
}

function dot(a: Vector3, b: Vector3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function sub(a: Vector3, b: Vector3): Vector3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function pointToRayDistance(
  ray: Ray,
  point: Vector3,
): { readonly distance: number; readonly depth: number } {
  const offset = sub(point, ray.origin);
  const depth = Math.max(0, dot(offset, ray.direction));
  const dx = offset[0] - ray.direction[0] * depth;
  const dy = offset[1] - ray.direction[1] * depth;
  const dz = offset[2] - ray.direction[2] * depth;

  return { depth, distance: Math.sqrt(dx * dx + dy * dy + dz * dz) };
}

function raySegmentDistance(
  ray: Ray,
  a: Vector3,
  b: Vector3,
): {
  readonly distance: number;
  readonly depth: number;
  readonly t: number;
  readonly point: Vector3;
} {
  const u = sub(b, a);
  const v = ray.direction;
  const w = sub(a, ray.origin);
  const uu = dot(u, u);
  const uv = dot(u, v);
  const vv = dot(v, v);
  const uw = dot(u, w);
  const vw = dot(v, w);
  const denom = uu * vv - uv * uv;
  const minDenom = 1e-9;
  const sc = denom < minDenom ? HALF : Math.min(1, Math.max(0, (uv * vw - vv * uw) / denom));
  const tc = Math.max(0, (uv * sc + vw) / Math.max(minDenom, vv));
  const segPoint: Vector3 = [a[0] + u[0] * sc, a[1] + u[1] * sc, a[2] + u[2] * sc];
  const rayPoint: Vector3 = [
    ray.origin[0] + v[0] * tc,
    ray.origin[1] + v[1] * tc,
    ray.origin[2] + v[2] * tc,
  ];
  const diff = sub(segPoint, rayPoint);

  return {
    depth: tc,
    distance: Math.sqrt(dot(diff, diff)),
    point: segPoint,
    t: sc,
  };
}

/**
 * Ray-picks either a major celestial body / space dock or the nearest position along the 3-strand (3, 2) torus-knot megastructure.
 * Clicking along the torus knot maps cleanly onto a global segment in `[0, totalSegments)`.
 * @param ray - Camera pick ray in scene space.
 * @param frame - Current orbital frame.
 * @param totalSegments - Number of topopolis segments (typically `1_800_000`).
 * @returns The nearest picked body or topopolis segment, or `undefined`.
 */
export function pickOrbital(
  ray: Ray,
  frame: OrbitalFrame,
  totalSegments: number,
): OrbitalPickHit | undefined {
  let bestBody: { readonly hit: OrbitalPickHit; readonly depth: number } | undefined;
  for (const body of frame.bodies) {
    if (body.kind === "topopolisSector") {
      continue;
    }
    const position = orbitalScenePoint(body.posAu);
    const { depth, distance } = pointToRayDistance(ray, position);
    if (distance <= BODY_HIT_RADIUS && (bestBody === undefined || depth < bestBody.depth)) {
      bestBody = { depth, hit: { body, kind: "body", position } };
    }
  }
  if (bestBody !== undefined) {
    return bestBody.hit;
  }
  const samples = frame.knotCenterline;
  const count = samples.length;
  if (count === 0 || totalSegments <= 0) {
    return undefined;
  }
  let bestKnot:
    { readonly segment: number; readonly depth: number; readonly position: Vector3 } | undefined;
  for (let index = 0; index < count; index++) {
    const start = samples[index];
    const end = samples[(index + 1) % count];
    if (start === undefined || end === undefined) {
      continue;
    }
    const check = raySegmentDistance(ray, orbitalScenePoint(start), orbitalScenePoint(end));
    if (
      check.distance <= KNOT_HIT_RADIUS &&
      (bestKnot === undefined || check.depth < bestKnot.depth)
    ) {
      const segment = Math.floor(((index + check.t) / count) * totalSegments) % totalSegments;
      bestKnot = { depth: check.depth, position: check.point, segment };
    }
  }

  return bestKnot === undefined
    ? undefined
    : { kind: "segment", position: bestKnot.position, segment: bestKnot.segment };
}
