import { createCubicLattice } from "../core/cubic-lattice.ts";
import { createRng } from "../core/rng.ts";
import { createWorld } from "../core/world.ts";
import type { WorldSpec } from "../core/world-types.ts";
import type { ParameterValue } from "../search/parameter.ts";
import { defineModel } from "./define.ts";

const LENGTH_MIN = 20;
const LENGTH_MAX = 1000;
const LENGTH_DEFAULT = 100;
const DENSITY_DEFAULT = 0.2;
const SPEED_MAX = 10;
const SPEED_DEFAULT = 5;
const SLOWDOWN_DEFAULT = 0.3;
const BASELINE_TICKS = 100;
/** Separates the stream that places the initial cars from the world's own stream, which no initial state may consume. */
const INITIAL_STATE_SALT = 0x7aff;

/** The values of the parameters of the traffic model. */
export interface TrafficParameters {
  /** The number of cells of the ring road. */
  readonly length: number;
  /** The share of cells that hold a car at the start. */
  readonly density: number;
  /** The fastest a car goes, in cells per tick. */
  readonly maxSpeed: number;
  /** The probability that a moving car slows by one cell per tick. */
  readonly slowdown: number;
}

/**
 * Reads the traffic parameters out of the values a model is built with.
 * @param values - A value for every parameter.
 * @returns The typed parameters.
 */
export function trafficParameters(
  values: Readonly<Record<string, ParameterValue>>,
): TrafficParameters {
  return {
    density: Number(values.density),
    length: Number(values.length),
    maxSpeed: Number(values.maxSpeed),
    slowdown: Number(values.slowdown),
  };
}

/**
 * The specification of the Nagel-Schreckenberg ring road: each cell holds a car, identified by a positive label, or nothing. A first synchronous pass lets each car accelerate, brake to the gap ahead and slow at random from the state at the start of the tick; a second moves every car by its new speed, each cell gathering the car that lands in it.
 * @param values - A value for every parameter.
 * @param seed - The seed of the world's generator.
 * @returns The specification, with an empty road.
 */
export function trafficWorldSpec(
  values: Readonly<Record<string, ParameterValue>>,
  seed: number,
): WorldSpec {
  const { length, maxSpeed, slowdown } = trafficParameters(values);

  return {
    kinds: [
      {
        anchored: true,
        fields: { label: { initial: 0, type: "i32" }, speed: { initial: 0, type: "i32" } },
        name: "road",
      },
    ],
    seed,
    space: createCubicLattice([{ size: length, wrap: true }], "von-neumann"),
    systems: [
      {
        kind: "road",
        mode: "synchronous",
        name: "drive",
        run: (mote, context) => {
          if (mote.get("label") === 0) {
            return;
          }
          let speed = Math.min(mote.get("speed") + 1, maxSpeed);
          for (let ahead = 1; ahead <= speed; ahead++) {
            if (context.read("road", (mote.slot + ahead) % length, "label") > 0) {
              speed = ahead - 1;
              break;
            }
          }
          if (speed > 0 && context.rng.nextFloat() < slowdown) {
            speed -= 1;
          }
          mote.set("speed", speed);
        },
      },
      {
        kind: "road",
        mode: "synchronous",
        name: "move",
        run: (mote, context) => {
          let label = 0;
          let speed = 0;
          for (let back = 0; back <= maxSpeed; back++) {
            const source = (mote.slot - back + length) % length;
            const arriving = context.read("road", source, "speed");
            if (context.read("road", source, "label") > 0 && arriving === back) {
              label = context.read("road", source, "label");
              speed = arriving;
              break;
            }
          }
          mote.set("label", label);
          mote.set("speed", speed);
        },
      },
    ],
  };
}

/**
 * The Nagel-Schreckenberg model of a single lane of traffic on a ring road: cars accelerate, brake to the gap ahead and slow at random, so jams form and drift backwards. Flow rises with density up to a critical density and falls beyond it.
 */
export const traffic = defineModel({
  baselineTicks: BASELINE_TICKS,
  build: (values, seed) => {
    const { density, length, maxSpeed } = trafficParameters(values);
    const spec = trafficWorldSpec(values, seed);
    const world = createWorld(spec);
    const cells = Array.from({ length }, (_, cell) => cell);
    const scatter = createRng(seed ^ INITIAL_STATE_SALT);
    const cars = Math.round(density * length);
    for (let index = 0; index < cars; index++) {
      const pick = index + scatter.nextInt(length - index);
      const chosen = cells[pick] ?? 0;
      cells[pick] = cells[index] ?? 0;
      cells[index] = chosen;
    }
    for (const [label, cell] of cells
      .slice(0, cars)
      .toSorted((a, b) => a - b)
      .entries()) {
      world.write("road", cell, "label", label + 1);
    }

    return {
      layers: [
        {
          field: "speed",
          kind: "road",
          label: "Speed",
          palette: "sequential",
          range: [0, maxSpeed],
        },
        { field: "label", kind: "road", label: "Car", palette: "categorical", range: "auto" },
      ],
      metrics: () => {
        let present = 0;
        let stopped = 0;
        let total = 0;
        for (let cell = 0; cell < length; cell++) {
          if (world.read("road", cell, "label") > 0) {
            present += 1;
            const speed = world.read("road", cell, "speed");
            total += speed;
            stopped += speed === 0 ? 1 : 0;
          }
        }

        return {
          cars: present,
          flow: total / length,
          jams: stopped,
          meanSpeed: present === 0 ? 0 : total / present,
        };
      },
      space: spec.space,
      world,
    };
  },
  category: "collective",
  defaults: {
    density: DENSITY_DEFAULT,
    length: LENGTH_DEFAULT,
    maxSpeed: SPEED_DEFAULT,
    slowdown: SLOWDOWN_DEFAULT,
  },
  id: "traffic",
  parameters: {
    density: { kind: "real", max: 1, min: 0 },
    length: { kind: "integer", max: LENGTH_MAX, min: LENGTH_MIN },
    maxSpeed: { kind: "integer", max: SPEED_MAX, min: 1 },
    slowdown: { kind: "real", max: 1, min: 0 },
  },
  summary:
    "The Nagel-Schreckenberg model of cars on a ring road: acceleration, braking to the gap and random slowdown produce jams that drift backwards.",
  title: "Traffic",
});
