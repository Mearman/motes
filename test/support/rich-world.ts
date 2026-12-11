import { createCubicLattice, createWorld } from "../../src/core/index.ts";
import type { SystemSpec, World, WorldSpec } from "../../src/core/index.ts";

/** A model that exercises every feature at once, shared by the unit tests and the cross-engine checks. */
export const SIDE = 8;
export const torus = createCubicLattice(
  [
    { size: SIDE, wrap: true },
    { size: SIDE, wrap: true },
  ],
  "moore",
);
/** The quantum of the water field, a power of two so every balance stays exact. */
const QUANTUM_BITS = 4;
export const Q = 2 ** -QUANTUM_BITS;
/** The model's rates and thresholds. */
const DIFFUSION_SHARE = 8;
const STEP_CHOICES = 3;
const BREED_ENERGY = 6;
const NEWBORN_ENERGY = 3;
const GROWTH_CHOICES = 4;
const GROW_PERIOD = 3;
/** The initial state of `seeded`: how much water the first cell and one other cell start with, and how many walkers there are. */

/** The water the first cell of `seeded` starts with. */
export const INITIAL_WATER = 100;
const SECOND_WATER_CELL = 27;
const SECOND_WATER_AMOUNT = 50.5;
const WALKER_COUNT = 5;

/** A model that exercises every feature at once: a synchronous conserved diffusion on anchored cells, a sequential system of free walkers that move, breed and die, and a slower system on another period. */
export function richSpec(seed: number): WorldSpec {
  const systems: SystemSpec[] = [
    {
      kind: "cell",
      mode: "synchronous",
      name: "diffuse",
      run: (mote, context) => {
        const amount = mote.get("water") / DIFFUSION_SHARE;
        for (const neighbour of context.space.neighbours(mote.slot)) {
          context.transfer("water", mote.slot, neighbour, amount);
        }
      },
    },
    {
      kind: "walker",
      mode: "sequential",
      name: "wander",
      run: (mote, context) => {
        const [x = 0, y = 0] = mote.position;
        mote.moveTo([
          x + context.rng.nextInt(STEP_CHOICES) - 1,
          y + context.rng.nextInt(STEP_CHOICES) - 1,
        ]);
        mote.set("energy", mote.get("energy") - 1 + context.rng.nextInt(STEP_CHOICES));
        if (mote.get("energy") > BREED_ENERGY) {
          context.spawn("walker", { fields: { energy: NEWBORN_ENERGY }, position: [x, y] });
          mote.set("energy", NEWBORN_ENERGY);
        } else if (mote.get("energy") <= 0) {
          mote.kill();
        }
      },
    },
    {
      kind: "cell",
      mode: "sequential",
      name: "grow",
      period: GROW_PERIOD,
      run: (mote, context) => {
        mote.set("soil", mote.get("soil") + context.rng.nextInt(GROWTH_CHOICES));
      },
    },
  ];

  return {
    kinds: [
      {
        anchored: true,
        fields: {
          soil: { initial: 0, type: "i32" },
          water: { initial: 0, quantum: Q, type: "f64" },
        },
        name: "cell",
      },
      { anchored: false, fields: { energy: { initial: 4, type: "f64" } }, name: "walker" },
    ],
    seed,
    space: torus,
    systems,
  };
}

export function seeded(seed: number): World {
  const world = createWorld(richSpec(seed));
  world.write("cell", 0, "water", INITIAL_WATER);
  world.write("cell", SECOND_WATER_CELL, "water", SECOND_WATER_AMOUNT);
  for (let index = 0; index < WALKER_COUNT; index++) {
    world.spawn("walker", { position: [index, index] });
  }

  return world;
}
