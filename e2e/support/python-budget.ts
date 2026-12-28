import { createModelWorld } from "@mearman/motes-wasm";
import type { Baseline } from "../../test/support/baselines.ts";

/** Starting Pyodide and installing the engine in a fresh browser downloads and compiles about fourteen megabytes, and the first check of a worker pays for it. */
export const PYTHON_START_MS = 150_000;

/** The factor every calibrated count of beats is multiplied by. The counts are the most seen in any engine on otherwise idle CI runners, whose processors differ in make and speed. A wait on a machine whose cores are shared with busy processes takes about as many beats or fewer, since the reference work is slowed with it, so the margin is for a machine whose cores and memory differ in speed by more than the runners' do. */
export const BEATS_MARGIN = 2;
/** The most beats a step of the page took: drawing the Blocks view of the heaviest model. */
const OBSERVED_PAGE_BEATS = 62;
/** The most beats the Python run of any model but the heaviest took. The cost of a model's Python rules differs between models by far more than their work does, so this is given to every run whatever its work, and it covers the start of Pyodide that a page's first run pays. */
const OBSERVED_START_BEATS = 116;
/** The most beats the Python run of the heaviest model took, all of which are charged to its work. */
export const HEAVIEST_OBSERVED_BEATS = 402;
/** The work of that run, as `pythonWork` counts it. */
export const HEAVIEST_OBSERVED_WORK = 72_063_720;

/** How many beats a step of the page may take: opening a model, drawing its stage or showing one of its views. */
export const PAGE_BEATS = BEATS_MARGIN * OBSERVED_PAGE_BEATS;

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
 * How many beats a run of a model may take, from the click that starts it to its reported digest: what the lighter models' runs took whatever their work, and the work at the cost the heaviest model's run had, both with the margin.
 * @param work - The run's work, as `pythonWork` counts it.
 * @returns The allowance in beats (`pace.ts`).
 */
export function runBeats(work: number): number {
  return Math.ceil(
    BEATS_MARGIN *
      (OBSERVED_START_BEATS + (HEAVIEST_OBSERVED_BEATS / HEAVIEST_OBSERVED_WORK) * work),
  );
}
