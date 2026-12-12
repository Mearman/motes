/**
 * Conway's Game of Life on a torus.
 *
 * A dead cell with exactly three living neighbours is born, a living cell with two or three survives, and every other cell is dead next tick. Every cell reads the state from the start of the tick, so the rule is applied synchronously. The same seed gives the same world as the engine's registered model and the Python source.
 */
import { createCubicLattice, createRng, createWorld } from "@mearman/motes-wasm";
import type { World } from "@mearman/motes-wasm";

const SIZE_DEFAULT = 48;
const DENSITY_DEFAULT = 0.3;
const BIRTH_COUNT = 3;
const SURVIVAL_COUNT = 2;
/** Separates the stream that scatters the initial cells from the world's own stream. */
const INITIAL_STATE_SALT = 0x2a_2a;

/** The parameters of the Game of Life, each defaulting to the registered model's. */
export interface LifeOptions {
  /** The cells along each side. */
  readonly size?: number;
  /** The chance a cell starts alive. */
  readonly density?: number;
}

/**
 * Builds the world: a torus of cells, each alive with probability `density`.
 * @param seed - The seed.
 * @param options - The parameters.
 * @returns The world at tick 0.
 */
export function build(seed: number, options: LifeOptions = {}): World {
  const { density = DENSITY_DEFAULT, size = SIZE_DEFAULT } = options;
  const space = createCubicLattice(
    [
      { size, wrap: true },
      { size, wrap: true },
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
  const scatter = createRng((seed ^ INITIAL_STATE_SALT) >>> 0);
  for (let cell = 0; cell < space.cellCount; cell++) {
    world.write("cell", cell, "alive", scatter.nextFloat() < density ? 1 : 0);
  }

  return world;
}
