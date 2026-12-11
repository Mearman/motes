import { cellsWithin } from "../core/cells-within.ts";
import { hypot } from "../core/math.ts";
import { createRng } from "../core/rng.ts";
import { createWorld } from "../core/world.ts";
import type { World, WorldSpec } from "../core/world-types.ts";
import type { ParameterValue } from "../search/parameter.ts";
import { defineModel } from "./define.ts";
import {
  groupSizes,
  meanNearestNeighbour,
  squareTorus,
  wrapCoordinate,
  wrapDelta,
} from "./torus.ts";
import type { Point } from "./torus.ts";

const SIZE_MIN = 16;
const SIZE_MAX = 96;
const SIZE_DEFAULT = 24;
const COUNT_MAX = 400;
const COUNT_DEFAULT = 60;
const VISION_MAX = 6;
const VISION_DEFAULT = 3;
const SPEED_LIMIT_MAX = 2;
const SPEED_LIMIT_DEFAULT = 0.4;
const SEPARATION_DISTANCE_MAX = 6;
const SEPARATION_DISTANCE_DEFAULT = 1.5;
const SEPARATION_DEFAULT = 0.4;
const ALIGNMENT_DEFAULT = 0.3;
const COHESION_DEFAULT = 0.1;
const BASELINE_TICKS = 100;
/** Separates the stream that scatters the initial boids from the world's own stream, which no initial state may consume. */
const INITIAL_STATE_SALT = 0xf10c;

/** The values of the parameters of the flocking model. */
export interface FlockingParameters {
  /** The side of the torus, in cells. */
  readonly size: number;
  /** The number of boids. */
  readonly count: number;
  /** How many rings of cells around its own a boid sees. */
  readonly vision: number;
  /** The largest speed a boid may have, in cells per tick. */
  readonly speedLimit: number;
  /** Neighbours closer than this push a boid away. */
  readonly separationDistance: number;
  /** The strength of the push away from close neighbours. */
  readonly separation: number;
  /** The share of the difference to the neighbours' mean velocity removed each tick. */
  readonly alignment: number;
  /** The strength of the pull toward the neighbours' centre. */
  readonly cohesion: number;
}

/**
 * Reads the flocking parameters out of the values a model is built with.
 * @param values - A value for every parameter.
 * @returns The typed parameters.
 */
export function flockingParameters(
  values: Readonly<Record<string, ParameterValue>>,
): FlockingParameters {
  return {
    alignment: Number(values.alignment),
    cohesion: Number(values.cohesion),
    count: Number(values.count),
    separation: Number(values.separation),
    separationDistance: Number(values.separationDistance),
    size: Number(values.size),
    speedLimit: Number(values.speedLimit),
    vision: Number(values.vision),
  };
}

function limited(vx: number, vy: number, limit: number): readonly [number, number] {
  const speed = hypot(vx, vy);

  return speed > limit ? [(vx / speed) * limit, (vy / speed) * limit] : [vx, vy];
}

/**
 * The specification of a flock's world: boids with a position and a velocity on a torus, each steering by separation, alignment and cohesion with the boids it sees. Every boid reads the state from the start of the tick, so the steering does not depend on the order of visit.
 * @param values - A value for every parameter.
 * @param seed - The seed of the world's generator.
 * @returns The specification, with no boids yet.
 */
export function flockingWorldSpec(
  values: Readonly<Record<string, ParameterValue>>,
  seed: number,
): WorldSpec {
  const parameters = flockingParameters(values);
  const { size, speedLimit, vision } = parameters;

  return {
    kinds: [
      {
        anchored: false,
        fields: {
          vx: { initial: 0, type: "f64" },
          vy: { initial: 0, type: "f64" },
          x: { initial: 0, type: "f64" },
          y: { initial: 0, type: "f64" },
        },
        name: "boid",
      },
    ],
    seed,
    space: squareTorus(size, "moore"),
    systems: [
      {
        kind: "boid",
        mode: "synchronous",
        name: "steer",
        run: (mote, context) => {
          const cell = mote.cell;
          if (cell === undefined) {
            throw new RangeError("a boid has left the torus");
          }
          const x = mote.get("x");
          const y = mote.get("y");
          let seen = 0;
          let velocityX = 0;
          let velocityY = 0;
          let offsetX = 0;
          let offsetY = 0;
          let pushX = 0;
          let pushY = 0;
          for (const near of cellsWithin(context.space, cell, vision)) {
            for (const other of context.occupants("boid", near)) {
              if (other === mote.slot) {
                continue;
              }
              const dx = wrapDelta(context.read("boid", other, "x") - x, size);
              const dy = wrapDelta(context.read("boid", other, "y") - y, size);
              const distance = hypot(dx, dy);
              seen += 1;
              velocityX += context.read("boid", other, "vx");
              velocityY += context.read("boid", other, "vy");
              offsetX += dx;
              offsetY += dy;
              if (distance > 0 && distance < parameters.separationDistance) {
                const push =
                  (parameters.separationDistance - distance) /
                  (parameters.separationDistance * distance);
                pushX -= dx * push;
                pushY -= dy * push;
              }
            }
          }
          let vx = mote.get("vx");
          let vy = mote.get("vy");
          const drive = parameters.separation * speedLimit;
          let steerX = pushX * drive;
          let steerY = pushY * drive;
          if (seen > 0) {
            steerX += parameters.alignment * (velocityX / seen - vx);
            steerY += parameters.alignment * (velocityY / seen - vy);
            const pull = (parameters.cohesion * speedLimit) / (vision * seen);
            steerX += offsetX * pull;
            steerY += offsetY * pull;
          }
          [vx, vy] = limited(vx + steerX, vy + steerY, speedLimit);
          const nextX = wrapCoordinate(x + vx, size);
          const nextY = wrapCoordinate(y + vy, size);
          mote.set("vx", vx);
          mote.set("vy", vy);
          mote.set("x", nextX);
          mote.set("y", nextY);
          mote.moveTo([nextX, nextY]);
        },
      },
    ],
  };
}

function boids(world: Readonly<World>): Point[] {
  return Array.from({ length: world.count("boid") }, (_, slot) => ({
    x: world.read("boid", slot, "x"),
    y: world.read("boid", slot, "y"),
  }));
}

/**
 * Boids flock on a torus. Each sees the boids within a number of rings of cells and steers away from those that are too close, toward the mean velocity of those it sees and toward their centre. Polarisation near 1 means the flock moves as one.
 */
export const flocking = defineModel({
  baselineTicks: BASELINE_TICKS,
  build: (values, seed) => {
    const parameters = flockingParameters(values);
    const { size, speedLimit, vision } = parameters;
    const spec = flockingWorldSpec(values, seed);
    const world = createWorld(spec);
    const scatter = createRng(seed ^ INITIAL_STATE_SALT);
    for (let index = 0; index < parameters.count; index++) {
      const x = scatter.nextFloat() * size;
      const y = scatter.nextFloat() * size;
      const [vx, vy] = limited(
        (scatter.nextFloat() * 2 - 1) * speedLimit,
        (scatter.nextFloat() * 2 - 1) * speedLimit,
        speedLimit,
      );
      world.spawn("boid", { fields: { vx, vy, x, y }, position: [x, y] });
    }

    return {
      layers: [
        {
          field: "vx",
          kind: "boid",
          label: "Horizontal velocity",
          palette: "diverging",
          range: [-speedLimit, speedLimit],
        },
      ],
      metrics: () => {
        const points = boids(world);
        let headingX = 0;
        let headingY = 0;
        for (let slot = 0; slot < points.length; slot++) {
          const vx = world.read("boid", slot, "vx");
          const vy = world.read("boid", slot, "vy");
          const speed = hypot(vx, vy);
          if (speed > 0) {
            headingX += vx / speed;
            headingY += vy / speed;
          }
        }

        return {
          flocks: groupSizes(points, size, vision).length,
          meanNearestNeighbour: meanNearestNeighbour(points, size),
          polarisation: points.length === 0 ? 0 : hypot(headingX, headingY) / points.length,
        };
      },
      space: spec.space,
      world,
    };
  },
  category: "collective",
  defaults: {
    alignment: ALIGNMENT_DEFAULT,
    cohesion: COHESION_DEFAULT,
    count: COUNT_DEFAULT,
    separation: SEPARATION_DEFAULT,
    separationDistance: SEPARATION_DISTANCE_DEFAULT,
    size: SIZE_DEFAULT,
    speedLimit: SPEED_LIMIT_DEFAULT,
    vision: VISION_DEFAULT,
  },
  id: "flocking",
  parameters: {
    alignment: { kind: "real", max: 1, min: 0 },
    cohesion: { kind: "real", max: 1, min: 0 },
    count: { kind: "integer", max: COUNT_MAX, min: 2 },
    separation: { kind: "real", max: 1, min: 0 },
    separationDistance: { kind: "real", max: SEPARATION_DISTANCE_MAX, min: 0.5 },
    size: { kind: "integer", max: SIZE_MAX, min: SIZE_MIN },
    speedLimit: { kind: "real", max: SPEED_LIMIT_MAX, min: 0.05 },
    vision: { kind: "integer", max: VISION_MAX, min: 1 },
  },
  summary:
    "Boids flock on a torus by steering away from close neighbours, toward their mean velocity and toward their centre.",
  title: "Flocking",
});
