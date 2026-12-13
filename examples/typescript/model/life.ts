/**
 * Conway's Game of Life on a torus, declared with the model API.
 *
 * A dead cell with exactly three living neighbours is born, a living cell with two or three survives, and every other cell is dead next tick. Every cell reads the state from the start of the tick, so the rule is synchronous. The same seed gives the same world as the engine's registered model.
 */
import { chance, count, model, total, u8 } from "@mearman/motes-wasm/model";

const SIZE_DEFAULT = 48;
const SIZE_MIN = 8;
const SIZE_MAX = 256;
const DENSITY_DEFAULT = 0.3;
const BIRTH_COUNT = 3;
const SURVIVAL_COUNT = 2;
const BASELINE_TICKS = 60;
/** Separates the stream that scatters the initial cells from the world's own stream. */
const INITIAL_STATE_SALT = 0x2a_2a;

const life = model("life", {
  baselineTicks: BASELINE_TICKS,
  category: "lattice",
  summary:
    "Conway's Game of Life on a torus: births, survival and death from the count of living neighbours.",
  title: "Game of Life",
});
const density = life.real("density", { initial: DENSITY_DEFAULT, max: 1, min: 0 });
const size = life.integer("size", { initial: SIZE_DEFAULT, max: SIZE_MAX, min: SIZE_MIN });
life.torus([size, size], "moore");
const cell = life.patches("cell", { alive: u8(0) });

life.setup(INITIAL_STATE_SALT, () => {
  for (const each of cell.all()) {
    each.set(cell.alive, chance(density.value) ? 1 : 0);
  }
});

life.rule("life", cell, "synchronous", (me) => {
  const neighbours = me.neighbours().sum(cell.alive);
  const survives = me.alive === 1 && neighbours === SURVIVAL_COUNT;
  me.set(cell.alive, neighbours === BIRTH_COUNT || survives ? 1 : 0);
});

life.metric("alive", () => total(cell.alive));
life.metric("density", () => total(cell.alive) / count(cell));
life.layer(cell.alive, "Alive", "binary", [0, 1]);

/** The definition the model declares, as a registered model carries it. */
export const definition = life.definition;
/** Builds the world: a torus of cells, each alive with probability `density`. */
export const build = life.build;
