import { describe, expect, it } from "vitest";
import {
  clampCamera,
  describeCamera,
  DISTANCE_MAX,
  DISTANCE_MIN,
  dragOrbit,
  eyeOf,
  multiply,
  orbit,
  PITCH_LIMIT,
  project,
  rayThrough,
  viewMatrix,
  viewProjection,
  wheelSteps,
  zoom,
  ZOOM_STEP,
} from "../src/web/camera.ts";
import type { OrbitCamera, Vector3 } from "../src/web/camera.ts";
import cases from "./fixtures/web-world-view-cases.json" with { type: "json" };

const DIGITS = 6;
const LOOSE_DIGITS = 4;
const ASPECT = 1.6;
const ROWS = 4;
const IDENTITY = Float32Array.from({ length: ROWS * ROWS }, (_, index) =>
  index % (ROWS + 1) === 0 ? 1 : 0,
);
const QUARTER_TURN = Math.PI / 2;
const FULL_TURN = 2 * Math.PI;
/** The entries of the view matrix's row giving view-space z, in column-major order. */
const Z_ROW = Array.from({ length: ROWS }, (_, column) => column * ROWS + 2);
/** A drag across a quarter of the picture's height. */
const QUARTER = 4;
/** A drag down a small part of the picture's height. */
const SMALL_DRAG_DIVISOR = 40;
/** A pitch well past either pole. */
const PAST_THE_POLE = 9;

function triple(values: readonly number[]): Vector3 {
  const [x = 0, y = 0, z = 0] = values;

  return [x, y, z];
}

function cameraOf(entry: {
  readonly distance: number;
  readonly pitch: number;
  readonly target: readonly number[];
  readonly yaw: number;
}): OrbitCamera {
  return { ...entry, target: triple(entry.target) };
}

const CAMERA = cameraOf(cases.camera.camera);

function distance(a: Vector3, b: Vector3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function along(from: Vector3, toward: Vector3, length: number): Vector3 {
  return [from[0] + toward[0] * length, from[1] + toward[1] * length, from[2] + toward[2] * length];
}

describe("the orbit camera", () => {
  it("sits its distance from the target, on +z at yaw 0 and pitch 0", () => {
    expect(distance(eyeOf(CAMERA), CAMERA.target)).toBeCloseTo(CAMERA.distance, DIGITS);
    const ahead = eyeOf({ distance: 2, pitch: 0, target: [0, 0, 0], yaw: 0 });
    expect(ahead[0]).toBeCloseTo(0, DIGITS);
    expect(ahead[1]).toBeCloseTo(0, DIGITS);
    expect(ahead[2]).toBeCloseTo(2, DIGITS);
  });

  it("projects its target to the centre of the picture and puts the eye at depth zero in view space", () => {
    const centre = project(viewProjection(CAMERA, ASPECT), CAMERA.target);
    expect(centre?.x).toBeCloseTo(0, DIGITS);
    expect(centre?.y).toBeCloseTo(0, DIGITS);
    const view = viewMatrix(CAMERA);
    const [x, y, z] = eyeOf(CAMERA);
    const [a = 0, b = 0, c = 0, d = 0] = Z_ROW.map((index) => view[index] ?? 0);
    expect(a * x + b * y + c * z + d).toBeCloseTo(0, LOOSE_DIGITS);
  });

  it("casts rays that pass through the points projecting to the same place", () => {
    const matrix = viewProjection(CAMERA, ASPECT);
    for (const [x = 0, y = 0] of cases.camera.pictureSamples) {
      const ray = rayThrough(CAMERA, ASPECT, { x, y });
      const landed = project(matrix, along(ray.origin, ray.direction, cases.camera.rayLength));
      expect(landed?.x).toBeCloseTo(x, LOOSE_DIGITS);
      expect(landed?.y).toBeCloseTo(y, LOOSE_DIGITS);
    }
  });

  it("returns nothing for a point behind the eye", () => {
    const eye = eyeOf(CAMERA);
    const back: Vector3 = [
      eye[0] - CAMERA.target[0],
      eye[1] - CAMERA.target[1],
      eye[2] - CAMERA.target[2],
    ];
    expect(project(viewProjection(CAMERA, 1), along(eye, back, 1))).toBeUndefined();
  });

  it("multiplies by the identity without change", () => {
    const view = viewMatrix(CAMERA);
    expect(Array.from(multiply(view, IDENTITY))).toEqual(Array.from(view));
    expect(Array.from(multiply(IDENTITY, view))).toEqual(Array.from(view));
  });

  it("keeps pitch short of the poles, distance in range and yaw in one turn", () => {
    const wild = clampCamera({ ...cases.camera.wild, target: [0, 0, 0] });
    expect(wild.pitch).toBe(PITCH_LIMIT);
    expect(wild.distance).toBe(DISTANCE_MAX);
    expect(wild.yaw).toBeCloseTo(FULL_TURN - QUARTER_TURN, DIGITS);
    expect(clampCamera({ ...wild, distance: 0, pitch: -PAST_THE_POLE }).distance).toBe(
      DISTANCE_MIN,
    );
    expect(orbit(CAMERA, 0, -PAST_THE_POLE).pitch).toBe(-PITCH_LIMIT);
  });

  it("turns a full turn for a drag of the picture's height, the opposite way to the drag", () => {
    const height = cases.camera.dragHeight;
    const turned = dragOrbit(CAMERA, { x: height / QUARTER, y: 0 }, height);
    expect(turned.yaw).toBeCloseTo(CAMERA.yaw - QUARTER_TURN + FULL_TURN, DIGITS);
    const raised = dragOrbit(CAMERA, { x: 0, y: height / SMALL_DRAG_DIVISOR }, height);
    expect(raised.pitch).toBeGreaterThan(CAMERA.pitch);
  });

  it("zooms by a constant factor per step, in for a wheel scrolled up", () => {
    expect(zoom(CAMERA, 1).distance).toBeCloseTo(CAMERA.distance / ZOOM_STEP, DIGITS);
    expect(zoom(zoom(CAMERA, 1), -1).distance).toBeCloseTo(CAMERA.distance, DIGITS);
    for (const { deltaY, steps } of cases.camera.wheel) {
      expect(wheelSteps(deltaY)).toBe(steps);
    }
  });

  it("describes where it looks from in words", () => {
    for (const { camera, text } of cases.camera.descriptions) {
      expect(describeCamera(cameraOf(camera))).toBe(text);
    }
  });
});
