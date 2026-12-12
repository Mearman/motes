import { cos, pow, sin, tan } from "@mearman/motes-wasm";

/**
 * The orbit camera of the three-dimensional views: the maths that turns a camera into matrices for a renderer, moves it under the pointer and the keyboard, and casts the ray under a point of the picture for picking. It uses the engine's correctly rounded functions, so a camera gives the same matrices in every engine, and is tested without a GPU.
 */

/** A point or direction in three dimensions. */
export type Vector3 = readonly [number, number, number];

/** A 4 by 4 matrix in column-major order, as WebGL reads a uniform matrix. */
export type Matrix4 = Float32Array;

/**
 * A camera circling a point: it sits `distance` away from `target`, turned `yaw` radians about the vertical axis (0 looks along -z from +z) and raised `pitch` radians above the horizontal plane.
 */
export interface OrbitCamera {
  /** The turn about the vertical axis, in radians. */
  readonly yaw: number;
  /** The elevation above the horizontal plane, in radians, within ±{@link PITCH_LIMIT}. */
  readonly pitch: number;
  /** The distance from the target, within [{@link DISTANCE_MIN}, {@link DISTANCE_MAX}]. */
  readonly distance: number;
  /** The point looked at. */
  readonly target: Vector3;
}

/** A point or a movement on the picture, in the units the function taking it names. */
export interface PicturePoint {
  readonly x: number;
  readonly y: number;
}

/** A ray: where it starts and its unit direction. */
export interface Ray {
  readonly origin: Vector3;
  readonly direction: Vector3;
}

/** The highest and lowest pitch, short of straight up or down, where the view's up direction would be undefined. */
export const PITCH_LIMIT = 1.5;
/** The nearest the camera may come to its target, in scene units (a drawn box's longest side is one unit). */
export const DISTANCE_MIN = 0.6;
/** The furthest the camera may go from its target. */
export const DISTANCE_MAX = 12;
/** The vertical field of view, in radians. */
export const FIELD_OF_VIEW = 0.8;
/** The near and far clipping distances, in scene units. */
const NEAR = 0.05;
const FAR = 40;

/** The share of a full turn one pixel of pointer drag turns the camera by, per pixel of the picture's height. */
const DRAG_TURNS_PER_HEIGHT = 1;
const FULL_TURN = 2 * Math.PI;
/** The arrow key presses that turn the camera half a turn. */
const KEY_PRESSES_PER_HALF_TURN = 24;
/** The turn one arrow key press gives, in radians. */
export const KEY_TURN = Math.PI / KEY_PRESSES_PER_HALF_TURN;
/** The factor one zoom step (a key press or a wheel notch) scales the distance by. */
export const ZOOM_STEP = 1.15;
/** The wheel delta, in pixels, that counts as one zoom step. */
const WHEEL_PIXELS_PER_STEP = 100;

const MATRIX_SIZE = 16;
const HALF = 0.5;
/** Indices of a column-major 4x4 matrix, named by row and column. */
const M = {
  r0c0: 0,
  r0c1: 4,
  r0c2: 8,
  r0c3: 12,
  r1c0: 1,
  r1c1: 5,
  r1c2: 9,
  r1c3: 13,
  r2c0: 2,
  r2c1: 6,
  r2c2: 10,
  r2c3: 14,
  r3c0: 3,
  r3c1: 7,
  r3c2: 11,
  r3c3: 15,
} as const;
const ROWS = 4;
/** The row of a matrix that gives a point's homogeneous w. */
const W_ROW = 3;

/**
 * An entry of a matrix the caller indexes within it.
 * @param matrix - The matrix.
 * @param index - The index.
 * @returns The entry.
 * @throws RangeError when the index is outside the matrix, a broken invariant of the caller.
 */
function cell(matrix: Readonly<Float32Array>, index: number): number {
  const value = matrix[index];
  if (value === undefined) {
    throw new RangeError(`no matrix entry ${String(index)}`);
  }

  return value;
}

/**
 * The sum of two vectors.
 * @param a - One vector.
 * @param b - The other.
 * @returns a + b.
 */
export function add(a: Vector3, b: Vector3): Vector3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

/**
 * A vector scaled.
 * @param a - The vector.
 * @param factor - The scale.
 * @returns factor * a.
 */
export function scale(a: Vector3, factor: number): Vector3 {
  return [a[0] * factor, a[1] * factor, a[2] * factor];
}

/**
 * The dot product.
 * @param a - One vector.
 * @param b - The other.
 * @returns a . b.
 */
export function dot3(a: Vector3, b: Vector3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

/**
 * The cross product.
 * @param a - One vector.
 * @param b - The other.
 * @returns a x b.
 */
export function cross(a: Vector3, b: Vector3): Vector3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

/**
 * A vector scaled to length one.
 * @param a - A vector that is not zero.
 * @returns The unit vector along it.
 * @throws RangeError for the zero vector, which has no direction.
 */
export function normalise(a: Vector3): Vector3 {
  const length = Math.sqrt(dot3(a, a));
  if (length === 0) {
    throw new RangeError("the zero vector has no direction");
  }

  return scale(a, 1 / length);
}

/**
 * The product of two matrices.
 * @param a - The left matrix.
 * @param b - The right matrix.
 * @returns a * b, which applies b first.
 */
export function multiply(a: Readonly<Matrix4>, b: Readonly<Matrix4>): Matrix4 {
  const out = new Float32Array(MATRIX_SIZE);
  for (let column = 0; column < ROWS; column++) {
    for (let row = 0; row < ROWS; row++) {
      let total = 0;
      for (let k = 0; k < ROWS; k++) {
        total += cell(a, k * ROWS + row) * cell(b, column * ROWS + k);
      }
      out[column * ROWS + row] = total;
    }
  }

  return out;
}

/**
 * A perspective projection.
 * @param aspect - The picture's width over its height.
 * @returns The matrix from view space to clip space.
 */
export function perspective(aspect: number): Matrix4 {
  const focal = 1 / tan(FIELD_OF_VIEW * HALF);
  const out = new Float32Array(MATRIX_SIZE);
  out[M.r0c0] = focal / aspect;
  out[M.r1c1] = focal;
  out[M.r2c2] = (FAR + NEAR) / (NEAR - FAR);
  out[M.r3c2] = -1;
  out[M.r2c3] = (2 * FAR * NEAR) / (NEAR - FAR);

  return out;
}

/** The camera's own axes: right, up and forward (the direction it looks). */
interface Basis {
  readonly right: Vector3;
  readonly up: Vector3;
  readonly forward: Vector3;
}

/**
 * Where the camera is.
 * @param camera - The camera.
 * @returns The eye point.
 */
export function eyeOf(camera: OrbitCamera): Vector3 {
  const reach = cos(camera.pitch) * camera.distance;

  return add(camera.target, [
    reach * sin(camera.yaw),
    sin(camera.pitch) * camera.distance,
    reach * cos(camera.yaw),
  ]);
}

function basisOf(camera: OrbitCamera): Basis {
  const forward = normalise(add(camera.target, scale(eyeOf(camera), -1)));
  const right = normalise(cross(forward, [0, 1, 0]));

  return { forward, right, up: cross(right, forward) };
}

/**
 * The view matrix of a camera: world space to the camera's space, looking down its -z axis.
 * @param camera - The camera.
 * @returns The matrix.
 */
export function viewMatrix(camera: OrbitCamera): Matrix4 {
  const { forward, right, up } = basisOf(camera);
  const eye = eyeOf(camera);
  const out = new Float32Array(MATRIX_SIZE);
  out[M.r0c0] = right[0];
  out[M.r0c1] = right[1];
  out[M.r0c2] = right[2];
  out[M.r1c0] = up[0];
  out[M.r1c1] = up[1];
  out[M.r1c2] = up[2];
  out[M.r2c0] = -forward[0];
  out[M.r2c1] = -forward[1];
  out[M.r2c2] = -forward[2];
  out[M.r0c3] = -dot3(right, eye);
  out[M.r1c3] = -dot3(up, eye);
  out[M.r2c3] = dot3(forward, eye);
  out[M.r3c3] = 1;

  return out;
}

/**
 * The matrix a renderer draws with: projection after view.
 * @param camera - The camera.
 * @param aspect - The picture's width over its height.
 * @returns The matrix from world space to clip space.
 */
export function viewProjection(camera: OrbitCamera, aspect: number): Matrix4 {
  return multiply(perspective(aspect), viewMatrix(camera));
}

/**
 * Where a point lands on the picture.
 * @param matrix - A view-projection matrix.
 * @param point - The point in world space.
 * @returns The normalised device coordinates (x right and y up in [-1, 1] when on screen) and the depth w, or `undefined` for a point behind the camera.
 */
export function project(
  matrix: Readonly<Matrix4>,
  point: Vector3,
): { readonly x: number; readonly y: number; readonly w: number } | undefined {
  const [px, py, pz] = point;
  const clip = (row: number): number =>
    cell(matrix, row) * px +
    cell(matrix, ROWS + row) * py +
    cell(matrix, 2 * ROWS + row) * pz +
    cell(matrix, W_ROW * ROWS + row);
  const w = clip(W_ROW);
  if (w <= 0) {
    return undefined;
  }

  return { w, x: clip(0) / w, y: clip(1) / w };
}

/**
 * The ray from the eye through a point of the picture, for picking.
 * @param camera - The camera.
 * @param aspect - The picture's width over its height.
 * @param ndc - The point in normalised device coordinates, x right and y up in [-1, 1].
 * @returns The ray.
 */
export function rayThrough(camera: OrbitCamera, aspect: number, ndc: PicturePoint): Ray {
  const { forward, right, up } = basisOf(camera);
  const reach = tan(FIELD_OF_VIEW * HALF);
  const direction = normalise(
    add(forward, add(scale(right, ndc.x * reach * aspect), scale(up, ndc.y * reach))),
  );

  return { direction, origin: eyeOf(camera) };
}

/**
 * Keeps a camera in its limits: pitch short of the poles, distance in range, yaw in [0, 2 pi).
 * @param camera - A camera.
 * @returns The camera in its limits.
 */
export function clampCamera(camera: OrbitCamera): OrbitCamera {
  return {
    distance: Math.min(DISTANCE_MAX, Math.max(DISTANCE_MIN, camera.distance)),
    pitch: Math.min(PITCH_LIMIT, Math.max(-PITCH_LIMIT, camera.pitch)),
    target: camera.target,
    yaw: ((camera.yaw % FULL_TURN) + FULL_TURN) % FULL_TURN,
  };
}

/**
 * Turns the camera about its target.
 * @param camera - The camera.
 * @param yaw - The turn about the vertical axis, in radians.
 * @param pitch - The change of elevation, in radians.
 * @returns The turned camera, in its limits.
 */
export function orbit(camera: OrbitCamera, yaw: number, pitch: number): OrbitCamera {
  return clampCamera({ ...camera, pitch: camera.pitch + pitch, yaw: camera.yaw + yaw });
}

/**
 * Turns the camera by a pointer drag: dragging the full height of the picture turns it a full turn.
 * @param camera - The camera.
 * @param drag - The pointer's movement in pixels, x right and y down.
 * @param height - The picture's height in pixels.
 * @returns The turned camera.
 */
export function dragOrbit(camera: OrbitCamera, drag: PicturePoint, height: number): OrbitCamera {
  const perPixel = (FULL_TURN * DRAG_TURNS_PER_HEIGHT) / Math.max(1, height);

  return orbit(camera, -drag.x * perPixel, drag.y * perPixel);
}

/**
 * Moves the camera towards or away from its target.
 * @param camera - The camera.
 * @param steps - Zoom steps: positive comes closer, negative goes away, fractions allowed.
 * @returns The camera, in its limits.
 */
export function zoom(camera: OrbitCamera, steps: number): OrbitCamera {
  return clampCamera({ ...camera, distance: camera.distance / pow(ZOOM_STEP, steps) });
}

/**
 * The zoom steps of a wheel movement.
 * @param deltaY - The wheel's vertical delta in pixels, positive scrolling down.
 * @returns The steps: scrolling up comes closer.
 */
export function wheelSteps(deltaY: number): number {
  return -deltaY / WHEEL_PIXELS_PER_STEP;
}

/** A camera's compass direction, for the text description of a view. */
const COMPASS: readonly string[] = [
  "front",
  "front right",
  "right",
  "back right",
  "back",
  "back left",
  "left",
  "front left",
];
const DEGREES_PER_HALF_TURN = 180;
const DEGREES_PER_RADIAN = DEGREES_PER_HALF_TURN / Math.PI;

/**
 * Describes a camera in words, for people who cannot see the picture.
 * @param camera - The camera.
 * @returns A sentence such as "Viewed from the front right, 26 degrees above, at distance 2.4".
 */
export function describeCamera(camera: OrbitCamera): string {
  const clamped = clampCamera(camera);
  const sector = Math.round((clamped.yaw / FULL_TURN) * COMPASS.length) % COMPASS.length;
  const elevation = Math.round(clamped.pitch * DEGREES_PER_RADIAN);
  const side = elevation >= 0 ? "above" : "below";

  return `Viewed from the ${COMPASS[sector] ?? "front"}, ${String(Math.abs(elevation))} degrees ${side}, at distance ${clamped.distance.toFixed(1)}`;
}
