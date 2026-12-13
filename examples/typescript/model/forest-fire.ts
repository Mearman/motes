/**
 * Trees grow on empty ground, lightning sets them alight and fire spreads to neighbouring trees, declared with the model API.
 *
 * The same seed gives the same world as the engine's registered model.
 */
import { chance, count, model, total, i32, u8 } from "@mearman/motes-wasm/model";

const SIZE_DEFAULT = 48;
const SIZE_MIN = 8;
const SIZE_MAX = 256;
const DENSITY_DEFAULT = 0.5;
const GROWTH_DEFAULT = 0.01;
const GROWTH_MAX = 0.2;
const LIGHTNING_DEFAULT = 0.0001;
const LIGHTNING_MAX = 0.01;
const BASELINE_TICKS = 200;
/** Separates the stream that scatters the initial trees from the world's own stream. */
const INITIAL_STATE_SALT = 0x3f_3f;

const EMPTY = 0;
const TREE = 1;
const BURNING = 2;

const forest = model("forest-fire", {
  baselineTicks: BASELINE_TICKS,
  category: "lattice",
  summary:
    "A forest on a torus where trees grow, lightning ignites them at random and fire spreads to neighbouring trees, leaving empty ground.",
  title: "Forest fire",
});
const density = forest.real("density", DENSITY_DEFAULT, 0, 1);
const growth = forest.real("growth", GROWTH_DEFAULT, 0, GROWTH_MAX);
const lightning = forest.real("lightning", LIGHTNING_DEFAULT, 0, LIGHTNING_MAX);
const neighbourhood = forest.choice("neighbourhood", "von-neumann", ["von-neumann", "moore"]);
const size = forest.integer("size", SIZE_DEFAULT, SIZE_MIN, SIZE_MAX);
forest.torus([size, size], neighbourhood);
const cell = forest.patches("cell", { burnt: i32(0), state: u8(EMPTY) });

forest.setup(INITIAL_STATE_SALT, () => {
  for (const each of cell.all()) {
    each.state = chance(density.value) ? TREE : EMPTY;
  }
});

forest.rule("forest-fire", cell, "synchronous", (me) => {
  if (me.state === BURNING) {
    me.state = EMPTY;

    return;
  }
  if (me.state === EMPTY) {
    if (chance(growth.value)) {
      me.state = TREE;
    }

    return;
  }
  const ignited = me.neighbours().countWhere(cell.state, BURNING) > 0;
  if (ignited || chance(lightning.value)) {
    me.state = BURNING;
    me.burnt += 1;
  }
});

forest.metric("burning", () => cell.all().countWhere(cell.state, BURNING));
forest.metric("burnt", () => total(cell.burnt));
forest.metric("treeFraction", () => cell.all().countWhere(cell.state, TREE) / count(cell));
forest.layer(cell.state, "Forest", "categorical", EMPTY, BURNING);

/** The definition the model declares, as a registered model carries it. */
export const definition = forest.definition;
/** Builds the world: a torus of empty ground and trees, none of them burning. */
export const build = forest.build;
