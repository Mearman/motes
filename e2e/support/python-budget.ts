import { createModelWorld } from "@mearman/motes-wasm";
import type { Baseline } from "../../test/support/baselines.ts";

/** Starting Pyodide and installing the engine in a fresh browser downloads and compiles about fourteen megabytes, and the first check of a worker pays for it. */
export const PYTHON_START_MS = 150_000;

/**
 * The slowest observed Python run of a baseline, in milliseconds: the Python check of the heaviest model (a geodesic planet of well over a million cells, run for the baseline's forty ticks) took about 156 seconds in Firefox on a CI runner, from the click that starts Pyodide to the status that reports the digest. The whole of that time is charged to the run, so the cost per unit below is an upper bound for that case, never a share of it.
 */
const SLOWEST_OBSERVED_MS = 156_000;
/** The work of that observation, in cell-ticks and agent-ticks, counted as `pythonWork` counts it: forty ticks over 1,801,528 cells in three tiers and 65 agents. */
const SLOWEST_OBSERVED_WORK = 72_063_720;
/** The factor the observation is multiplied by, so a runner twice as slow as the slowest seen still passes. */
export const PYTHON_RUN_MARGIN = 2;
/** What one cell or agent costs for one tick in the in-browser Python run, in milliseconds: the slowest observation over its work. */
export const PYTHON_MS_PER_UNIT = SLOWEST_OBSERVED_MS / SLOWEST_OBSERVED_WORK;

/**
 * The work a baseline's Python run does: every tick updates every cell of every tier and moves every agent, so the work is the ticks times the cells and agents. The cell count is read from the registered model's own world, so it follows the model's definition rather than a copy of its size.
 * @param id - The registered model.
 * @param baseline - The model's committed baseline, whose seed and ticks the run uses and whose agent layers are counted.
 * @returns The ticks times the cells of every tier plus the agents.
 */
export function pythonWork(id: string, baseline: Baseline): number {
  using world = createModelWorld(id, {}, baseline.seed);
  let cells = 0;
  for (let tier = 0; tier < world.tierCount(); tier += 1) {
    cells += world.tierSpace(tier).cellCount;
  }
  const agents = baseline.agents.reduce((total, layer) => total + layer.count, 0);

  return baseline.ticks * (cells + agents);
}

/**
 * How long the in-browser Python check of a model may take, from the click that runs it to its reported digest: the fixed Pyodide start, which a worker's first check pays whatever the model, and the run itself at the slowest observed cost per unit of work with the margin.
 * @param work - The run's work, as `pythonWork` counts it.
 * @returns The budget in milliseconds.
 */
export function pythonBudgetMs(work: number): number {
  return PYTHON_START_MS + Math.ceil(PYTHON_RUN_MARGIN * PYTHON_MS_PER_UNIT * work);
}
