/**
 * Trees grow on empty ground, lightning sets them alight and fire spreads to neighbouring trees.
 *
 * The same seed gives the same world as the engine's registered model and the Python source.
 */
import { createCubicLattice, createRng, createWorld } from "@mearman/motes-wasm";
import type { World } from "@mearman/motes-wasm";

const SIZE_DEFAULT = 48;
const DENSITY_DEFAULT = 0.5;
const GROWTH_DEFAULT = 0.01;
const LIGHTNING_DEFAULT = 0.0001;
/** Separates the stream that scatters the initial trees from the world's own stream. */
const INITIAL_STATE_SALT = 0x3f_3f;

const EMPTY = 0;
const TREE = 1;
const BURNING = 2;

/** The model's parameters. */
export interface ForestOptions {
  /** The cells along each side. */
  readonly size?: number;
  /** The chance a cell starts as a tree. */
  readonly density?: number;
  /** The chance per tick that empty ground grows a tree. */
  readonly growth?: number;
  /** The chance per tick that lightning sets a tree alight. */
  readonly lightning?: number;
}

/**
 * Builds the world: a torus of empty ground and trees, none of them burning.
 * @param seed - The seed.
 * @param options - The parameters, each at its default when absent.
 * @returns The world at tick 0.
 */
export function build(seed: number, options: ForestOptions = {}): World {
  const {
    density = DENSITY_DEFAULT,
    growth = GROWTH_DEFAULT,
    lightning = LIGHTNING_DEFAULT,
    size = SIZE_DEFAULT,
  } = options;
  const space = createCubicLattice(
    [
      { size, wrap: true },
      { size, wrap: true },
    ],
    "von-neumann",
  );
  const world = createWorld({
    kinds: [
      {
        anchored: true,
        fields: { burnt: { initial: 0, type: "i32" }, state: { initial: EMPTY, type: "u8" } },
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
        run: (mote, context): void => {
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
          const ignited = Array.from(context.space.neighbours(mote.slot)).some(
            (neighbour) => context.read("cell", neighbour, "state") === BURNING,
          );
          if (ignited || context.rng.nextFloat() < lightning) {
            mote.set("state", BURNING);
            mote.set("burnt", mote.get("burnt") + 1);
          }
        },
      },
    ],
  });
  const scatter = createRng((seed ^ INITIAL_STATE_SALT) >>> 0);
  for (let slot = 0; slot < space.cellCount; slot++) {
    world.write("cell", slot, "state", scatter.nextFloat() < density ? TREE : EMPTY);
  }

  return world;
}
