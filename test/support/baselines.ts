import { evaluateModel } from "../../src/models/index.ts";
import type { ModelDefinition } from "../../src/models/index.ts";

/** The seed every stored baseline is computed from. */
export const BASELINE_SEED = 1;

export interface Baseline {
  readonly seed: number;
  readonly ticks: number;
  readonly metrics: Readonly<Record<string, number>>;
}

/**
 * The metrics a model has after its baseline run: default parameters, the baseline seed, the model's own tick count.
 * @param model - The model.
 * @returns The baseline.
 */
export function baselineFor(model: ModelDefinition): Baseline {
  return {
    metrics: evaluateModel(model, {}, BASELINE_SEED, model.baselineTicks),
    seed: BASELINE_SEED,
    ticks: model.baselineTicks,
  };
}
