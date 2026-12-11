import { createCubicLattice } from "../core/cubic-lattice.ts";
import { createRng } from "../core/rng.ts";
import { createWorld } from "../core/world.ts";
import { defineModel } from "./define.ts";

const SIZE_MIN = 8;
const SIZE_MAX = 256;
const SIZE_DEFAULT = 48;
const DENSITY_DEFAULT = 0.3;
const BIRTH_COUNT = 3;
const SURVIVAL_COUNT = 2;
const BASELINE_TICKS = 60;
/** Separates the stream that scatters the initial cells from the world's own stream, which no initial state may consume. */
const INITIAL_STATE_SALT = 0x2a2a;

/**
 * Conway's Game of Life on a torus: a dead cell with exactly three living neighbours is born, a living cell with two or three survives, every other cell is dead next tick. Every cell reads the state from the start of the tick, so the rule is applied synchronously.
 */
export const life = defineModel({
  baselineTicks: BASELINE_TICKS,
  build: (values, seed) => {
    const size = Number(values.size);
    const density = Number(values.density);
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
          run: (mote, context) => {
            let neighbours = 0;
            for (const cell of context.space.neighbours(mote.slot)) {
              neighbours += context.read("cell", cell, "alive");
            }
            const alive = mote.get("alive") === 1;
            mote.set(
              "alive",
              neighbours === BIRTH_COUNT || (alive && neighbours === SURVIVAL_COUNT) ? 1 : 0,
            );
          },
        },
      ],
    });
    const scatter = createRng(seed ^ INITIAL_STATE_SALT);
    for (let cell = 0; cell < space.cellCount; cell++) {
      world.write("cell", cell, "alive", scatter.nextFloat() < density ? 1 : 0);
    }

    return {
      layers: [{ field: "alive", kind: "cell", label: "Alive", palette: "binary", range: [0, 1] }],
      metrics: () => {
        const living = world.total("cell", "alive");

        return { alive: living, density: living / space.cellCount };
      },
      space,
      world,
    };
  },
  category: "lattice",
  defaults: { density: DENSITY_DEFAULT, size: SIZE_DEFAULT },
  id: "life",
  parameters: {
    density: { kind: "real", max: 1, min: 0 },
    size: { kind: "integer", max: SIZE_MAX, min: SIZE_MIN },
  },
  summary:
    "Conway's Game of Life on a torus: births, survival and death from the count of living neighbours.",
  title: "Game of Life",
});
