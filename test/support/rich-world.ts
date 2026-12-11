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
export const Q = 2 ** -4;

/** A model that exercises every feature at once: a synchronous conserved diffusion on anchored cells, a sequential system of free walkers that move, breed and die, and a slower system on another period. */
export function richSpec(seed: number): WorldSpec {
  const systems: SystemSpec[] = [
    {
      kind: "cell",
      mode: "synchronous",
      name: "diffuse",
      run: (mote, context) => {
        const amount = mote.get("water") / 8;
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
        mote.moveTo([x + context.rng.nextInt(3) - 1, y + context.rng.nextInt(3) - 1]);
        mote.set("energy", mote.get("energy") - 1 + context.rng.nextInt(3));
        if (mote.get("energy") > 6) {
          context.spawn("walker", { fields: { energy: 3 }, position: [x, y] });
          mote.set("energy", 3);
        } else if (mote.get("energy") <= 0) {
          mote.kill();
        }
      },
    },
    {
      kind: "cell",
      mode: "sequential",
      name: "grow",
      period: 3,
      run: (mote, context) => {
        mote.set("soil", mote.get("soil") + context.rng.nextInt(4));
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
  world.write("cell", 0, "water", 100);
  world.write("cell", 27, "water", 50.5);
  for (let index = 0; index < 5; index++) {
    world.spawn("walker", { position: [index, index] });
  }

  return world;
}
