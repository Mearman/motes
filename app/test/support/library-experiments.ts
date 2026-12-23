import type { AnalysisOptions, EvaluationRecord, SearchOptions } from "@mearman/motes-wasm";
import { analysisOptions, searchOptions } from "../../src/experiments/experiment.ts";
import type { Experiment, ShardSpec } from "../../src/experiments/experiment.ts";
import { logRows } from "../../src/experiments/log-files.ts";
import type { LogRow } from "../../src/experiments/log-files.ts";
import { libraryTarget } from "../../src/experiments/target.ts";
import type { Target } from "../../src/experiments/target.ts";

/** An experiment on a model the engine registers. */
export type LibraryExperiment = Experiment & { readonly model: string };

function targetOf(experiment: LibraryExperiment): Target {
  return libraryTarget(experiment.model);
}

/**
 * The search of an experiment on a registered model.
 * @param experiment - The experiment.
 * @returns Its options.
 */
export function librarySearch(experiment: LibraryExperiment): SearchOptions {
  return searchOptions(experiment, targetOf(experiment));
}

/**
 * The sensitivity analysis of an experiment on a registered model.
 * @param experiment - The experiment.
 * @param shard - The shard of the design to keep.
 * @returns Its options.
 */
export function libraryAnalysis(experiment: LibraryExperiment, shard: ShardSpec): AnalysisOptions {
  return analysisOptions(experiment, targetOf(experiment), shard);
}

/**
 * The rows of the log of an experiment on a registered model.
 * @param experiment - The experiment.
 * @param records - The log.
 * @param base - What goes before each link's fragment.
 * @returns The rows.
 */
export async function libraryRows(
  experiment: LibraryExperiment,
  records: readonly EvaluationRecord[],
  base: string,
): Promise<LogRow[]> {
  return logRows(experiment, targetOf(experiment), records, base);
}
