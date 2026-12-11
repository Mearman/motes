import { createCubicLattice } from "../core/cubic-lattice.ts";
import { createRng } from "../core/rng.ts";
import { createWorld } from "../core/world.ts";
import { defineModel } from "./define.ts";
import type { WorldSpec } from "../core/world-types.ts";
import type { ParameterValue } from "../search/parameter.ts";

const SIZE_MIN = 8;
const SIZE_MAX = 256;
const SIZE_DEFAULT = 48;
const DENSITY_DEFAULT = 0.5;
const GROWTH_MAX = 0.2;
const GROWTH_DEFAULT = 0.01;
const LIGHTNING_MAX = 0.01;
const LIGHTNING_DEFAULT = 0.0001;
const BASELINE_TICKS = 200;
/** Separates the stream that scatters the initial trees from the world's own stream, which no initial state may consume. */
const INITIAL_STATE_SALT = 0x3f3f;

/** The state of a cell: nothing growing there. */
export const EMPTY = 0;
/** The state of a cell: a tree that can catch fire. */
export const TREE = 1;
/** The state of a cell: a tree on fire, which is empty on the next tick. */
export const BURNING = 2;

/**
 * The specification of a forest fire world: everything that defines it apart from its evolving state, so a snapshot of a run can be restored against it.
 * @param values - A value for every parameter of the model.
 * @param seed - The seed of the world's generator.
 * @returns The world specification.
 */
export function forestFireSpec(
  values: Readonly<Record<string, ParameterValue>>,
  seed: number,
): WorldSpec {
  const size = Number(values.size);
  const growth = Number(values.growth);
  const lightning = Number(values.lightning);
  const space = createCubicLattice(
    [
      { size, wrap: true },
      { size, wrap: true },
    ],
    values.neighbourhood === "moore" ? "moore" : "von-neumann",
  );

  return {
    kinds: [
      {
        anchored: true,
        fields: {
          burnt: { initial: 0, type: "i32" },
          state: { initial: EMPTY, type: "u8" },
        },
        name: "cell",
      },
    ],
    seed,
    space,
    systems: [
      {
        kind: "cell",
        mode: "synchronous",
        name: "forest-fire",
        run: (mote, context) => {
          const state = mote.get("state");
          if (state === BURNING) {
            mote.set("state", EMPTY);

            return;
          }
          if (state === EMPTY) {
            if (context.rng.nextFloat() < growth) {
              mote.set("state", TREE);
            }

            return;
          }
          let ignited = false;
          for (const neighbour of context.space.neighbours(mote.slot)) {
            if (context.read("cell", neighbour, "state") === BURNING) {
              ignited = true;
              break;
            }
          }
          if (ignited || context.rng.nextFloat() < lightning) {
            mote.set("state", BURNING);
            mote.set("burnt", mote.get("burnt") + 1);
          }
        },
      },
    ],
  };
}

/**
 * A forest on a torus. An empty cell grows a tree with a small probability each tick, a tree struck by lightning with a small probability or next to a burning tree catches fire, and a burning tree leaves an empty cell. Every cell reads the state from the start of the tick, so fire advances one cell per tick.
 */
export const forestFire = defineModel({
  baselineTicks: BASELINE_TICKS,
  build: (values, seed) => {
    const spec = forestFireSpec(values, seed);
    const world = createWorld(spec);
    const density = Number(values.density);
    const scatter = createRng(seed ^ INITIAL_STATE_SALT);
    for (let cell = 0; cell < spec.space.cellCount; cell++) {
      world.write("cell", cell, "state", scatter.nextFloat() < density ? TREE : EMPTY);
    }

    return {
      layers: [
        {
          field: "state",
          kind: "cell",
          label: "Forest",
          palette: "categorical",
          range: [EMPTY, BURNING],
        },
      ],
      metrics: () => {
        let trees = 0;
        let burning = 0;
        for (let cell = 0; cell < spec.space.cellCount; cell++) {
          const state = world.read("cell", cell, "state");
          trees += state === TREE ? 1 : 0;
          burning += state === BURNING ? 1 : 0;
        }

        return {
          burning,
          burnt: world.total("cell", "burnt"),
          treeFraction: trees / spec.space.cellCount,
        };
      },
      space: spec.space,
      world,
    };
  },
  category: "lattice",
  defaults: {
    density: DENSITY_DEFAULT,
    growth: GROWTH_DEFAULT,
    lightning: LIGHTNING_DEFAULT,
    neighbourhood: "von-neumann",
    size: SIZE_DEFAULT,
  },
  id: "forest-fire",
  parameters: {
    density: { kind: "real", max: 1, min: 0 },
    growth: { kind: "real", max: GROWTH_MAX, min: 0 },
    lightning: { kind: "real", max: LIGHTNING_MAX, min: 0 },
    neighbourhood: { choices: ["von-neumann", "moore"], kind: "choice" },
    size: { kind: "integer", max: SIZE_MAX, min: SIZE_MIN },
  },
  summary:
    "A forest on a torus where trees grow, lightning ignites them at random and fire spreads to neighbouring trees, leaving empty ground.",
  title: "Forest fire",
});
