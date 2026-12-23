/**
 * Conway's Game of Life built as a `World` with the engine alone, not the model API: code the app opens but cannot run on the stage, which needs a model's layers and metrics.
 */
import { createCubicLattice, createWorld } from "@mearman/motes-wasm";
import type { World } from "@mearman/motes-wasm";

const SIZE = 48;
const BIRTH_COUNT = 3;
const SURVIVAL_COUNT = 2;

/**
 * Builds the world: a torus of dead cells but for a blinker.
 * @param seed - The seed.
 * @returns The world at tick 0.
 */
export function build(seed: number): World {
  const space = createCubicLattice(
    [
      { size: SIZE, wrap: true },
      { size: SIZE, wrap: true },
    ],
    "moore",
  );
  const world = createWorld({
    kinds: [{ anchored: true, fields: { alive: { initial: 0, type: "u8" } }, name: "cell" }],
    seed,
    space,
    systems: [
      {
        kind: "cell",
        mode: "synchronous",
        name: "life",
        run: (mote, context): void => {
          let neighbours = 0;
          for (const cell of context.space.neighbours(mote.slot)) {
            neighbours += context.read("cell", cell, "alive");
          }
          const alive = mote.get("alive") === 1;
          const born = neighbours === BIRTH_COUNT || (alive && neighbours === SURVIVAL_COUNT);
          mote.set("alive", born ? 1 : 0);
        },
      },
    ],
  });
  for (let cell = 0; cell < BIRTH_COUNT; cell++) {
    world.write("cell", cell, "alive", 1);
  }

  return world;
}
