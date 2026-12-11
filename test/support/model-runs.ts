import { restoreWorld } from "../../src/core/index.ts";
import type { WorldSpec } from "../../src/core/index.ts";
import { instantiate } from "../../src/models/index.ts";
import type { ModelDefinition } from "../../src/models/index.ts";
import type { ParameterValue } from "../../src/search/parameter.ts";

/** The final state of a run carried straight through and of the same run interrupted by a snapshot and resumed from it. */
export interface ResumedRun {
  readonly straight: Uint8Array;
  readonly resumed: Uint8Array;
}

/** What {@link runWithResume} runs. */
export interface ResumeCase {
  /** The model. */
  readonly model: ModelDefinition;
  /** The model's world specification for the same values and seed. */
  readonly spec: WorldSpec;
  /** The chosen parameter values. */
  readonly values: Readonly<Record<string, ParameterValue>>;
  /** The seed. */
  readonly seed: number;
  /** How many ticks each run lasts. */
  readonly ticks: number;
  /** The tick at which the second run is snapshotted and resumed, below `ticks`. */
  readonly pause: number;
}

/**
 * Runs a model twice for the same ticks: once without a pause and once restored mid-run from a snapshot against the model's own world specification.
 * @param run - The case to run.
 * @returns The final bytes of both runs.
 */
export function runWithResume(run: ResumeCase): ResumedRun {
  const straight = instantiate(run.model, run.values, run.seed);
  straight.world.run(run.ticks);
  const first = instantiate(run.model, run.values, run.seed);
  first.world.run(run.pause);
  const resumed = restoreWorld(run.spec, first.world.serialise());
  resumed.run(run.ticks - run.pause);

  return { resumed: resumed.serialise(), straight: straight.world.serialise() };
}

/**
 * Reads one named metric.
 * @param metrics - A model's metrics.
 * @param name - The metric's name.
 * @returns The value.
 * @throws RangeError when the model reports no metric of that name.
 */
export function metricOf(metrics: Readonly<Record<string, number>>, name: string): number {
  const value = metrics[name];
  if (value === undefined) {
    throw new RangeError(`no metric ${name}`);
  }

  return value;
}
