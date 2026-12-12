/**
 * Boids flocking on a torus.
 *
 * Each boid steers away from close neighbours, toward their mean velocity and toward their centre, then moves. The same seed gives the same world as the engine's registered model and the Python source.
 */
import {
  cellsWithin,
  createCubicLattice,
  createRng,
  createWorld,
  hypot,
} from "@mearman/motes-wasm";
import type { Context, FieldSpec, Mote, World } from "@mearman/motes-wasm";

const SIZE_DEFAULT = 24;
const COUNT_DEFAULT = 60;
const VISION = 3;
const SPEED_LIMIT = 0.4;
const SEPARATION_DISTANCE = 1.5;
const SEPARATION = 0.4;
const ALIGNMENT = 0.3;
const COHESION = 0.1;
/** Separates the stream that places the boids from the world's own stream. */
const INITIAL_STATE_SALT = 0xf1_0c;
const HALF = 0.5;
const DOUBLE = 2;

/**
 * Wraps a coordinate onto the torus.
 * @param value - The coordinate.
 * @param size - The side of the torus.
 * @returns The coordinate in [0, size).
 */
function wrapCoordinate(value: number, size: number): number {
  return ((value % size) + size) % size;
}

/**
 * The shortest signed difference between two coordinates on the torus.
 * @param difference - The plain difference.
 * @param size - The side of the torus.
 * @returns The difference across the nearer way round.
 */
function wrapDelta(difference: number, size: number): number {
  const half = size * HALF;
  if (difference > half) {
    return difference - size;
  }
  if (difference < -half) {
    return difference + size;
  }

  return difference;
}

/**
 * A velocity no faster than the speed limit, in the same direction.
 * @param vx - The horizontal velocity.
 * @param vy - The vertical velocity.
 * @returns The limited velocity.
 */
function limited(vx: number, vy: number): readonly [number, number] {
  const speed = hypot(vx, vy);

  return speed > SPEED_LIMIT ? [(vx / speed) * SPEED_LIMIT, (vy / speed) * SPEED_LIMIT] : [vx, vy];
}

/** What a boid sees of the others within its vision. */
interface Neighbourhood {
  seen: number;
  velocityX: number;
  velocityY: number;
  offsetX: number;
  offsetY: number;
  pushX: number;
  pushY: number;
}

/**
 * Sums what a boid sees of every other boid within its vision.
 * @param mote - The boid.
 * @param context - The pass.
 * @param size - The side of the torus.
 * @returns The sums.
 */
function look(mote: Mote, context: Context, size: number): Neighbourhood {
  const { cell } = mote;
  if (cell === undefined) {
    throw new RangeError("a boid has left the torus");
  }
  const x = mote.get("x");
  const y = mote.get("y");
  const sums = { offsetX: 0, offsetY: 0, pushX: 0, pushY: 0, seen: 0, velocityX: 0, velocityY: 0 };
  for (const near of cellsWithin(context.space, cell, VISION)) {
    for (const other of context.occupants("boid", near)) {
      if (other !== mote.slot) {
        const dx = wrapDelta(context.read("boid", other, "x") - x, size);
        const dy = wrapDelta(context.read("boid", other, "y") - y, size);
        const distance = hypot(dx, dy);
        sums.seen += 1;
        sums.velocityX += context.read("boid", other, "vx");
        sums.velocityY += context.read("boid", other, "vy");
        sums.offsetX += dx;
        sums.offsetY += dy;
        if (distance > 0 && distance < SEPARATION_DISTANCE) {
          const push = (SEPARATION_DISTANCE - distance) / (SEPARATION_DISTANCE * distance);
          sums.pushX -= dx * push;
          sums.pushY -= dy * push;
        }
      }
    }
  }

  return sums;
}

/** The parameters of the flock, each defaulting to the registered model's. */
export interface FlockingOptions {
  /** The side of the torus. */
  readonly size?: number;
  /** The number of boids. */
  readonly count?: number;
}

/**
 * Builds the world: `count` boids at random places and headings.
 * @param seed - The seed.
 * @param options - The parameters.
 * @returns The world at tick 0.
 */
export function build(seed: number, options: FlockingOptions = {}): World {
  const { count = COUNT_DEFAULT, size = SIZE_DEFAULT } = options;
  const space = createCubicLattice(
    [
      { size, wrap: true },
      { size, wrap: true },
    ],
    "moore",
  );
  const field: FieldSpec = { initial: 0, type: "f64" };
  const world = createWorld({
    kinds: [
      { anchored: false, fields: { vx: field, vy: field, x: field, y: field }, name: "boid" },
    ],
    seed,
    space,
    systems: [
      {
        kind: "boid",
        mode: "synchronous",
        name: "steer",
        run: (mote, context): void => {
          const seen = look(mote, context, size);
          const vx = mote.get("vx");
          const vy = mote.get("vy");
          const drive = SEPARATION * SPEED_LIMIT;
          let steerX = seen.pushX * drive;
          let steerY = seen.pushY * drive;
          if (seen.seen > 0) {
            steerX += ALIGNMENT * (seen.velocityX / seen.seen - vx);
            steerY += ALIGNMENT * (seen.velocityY / seen.seen - vy);
            const pull = (COHESION * SPEED_LIMIT) / (VISION * seen.seen);
            steerX += seen.offsetX * pull;
            steerY += seen.offsetY * pull;
          }
          const [nextVx, nextVy] = limited(vx + steerX, vy + steerY);
          const nextX = wrapCoordinate(mote.get("x") + nextVx, size);
          const nextY = wrapCoordinate(mote.get("y") + nextVy, size);
          mote.set("vx", nextVx);
          mote.set("vy", nextVy);
          mote.set("x", nextX);
          mote.set("y", nextY);
          mote.moveTo([nextX, nextY]);
        },
      },
    ],
  });
  const scatter = createRng((seed ^ INITIAL_STATE_SALT) >>> 0);
  for (let boid = 0; boid < count; boid++) {
    const x = scatter.nextFloat() * size;
    const y = scatter.nextFloat() * size;
    const [vx, vy] = limited(
      (scatter.nextFloat() * DOUBLE - 1) * SPEED_LIMIT,
      (scatter.nextFloat() * DOUBLE - 1) * SPEED_LIMIT,
    );
    world.spawn("boid", { fields: { vx, vy, x, y }, position: [x, y] });
  }

  return world;
}
