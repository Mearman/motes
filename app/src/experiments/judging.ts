import type { EvaluationRecord, ObjectiveSpec } from "@mearman/motes-wasm";
import { listed } from "./experiment.ts";
import type { Experiment } from "./experiment.ts";

/**
 * How the value of an objective is made from the runs of a candidate, for the pages that show it.
 * @param experiment - The experiment.
 * @returns Such as "the worst of 2 replicates", or undefined when a candidate has one run, whose value it is.
 */
export function madeFrom(
  experiment: Pick<Experiment, "aggregate" | "replicates">,
): string | undefined {
  const { aggregate = "mean", replicates } = experiment;

  return replicates > 1 ? `the ${aggregate} of ${String(replicates)} replicates` : undefined;
}

/**
 * The run whose metric is the worst of a candidate's for an objective: the largest of one minimised and the smallest of one maximised, the earliest on a tie.
 * @param runs - The candidate's runs, in replicate order.
 * @param objective - The objective.
 * @returns The run, or undefined when none reports the metric.
 */
export function worstRun(
  runs: readonly EvaluationRecord[],
  objective: ObjectiveSpec,
): EvaluationRecord | undefined {
  const sign = objective.direction === "maximise" ? -1 : 1;
  let worst: { readonly run: EvaluationRecord; readonly value: number } | undefined;
  for (const run of runs) {
    const metric = run.metrics[objective.name];
    if (metric !== undefined && (worst === undefined || sign * metric > worst.value)) {
      worst = { run, value: sign * metric };
    }
  }

  return worst?.run;
}

/** A run to open for a candidate, and what it shows of it. */
export interface ShownRun {
  readonly run: EvaluationRecord;
  /** Which of the candidate's runs it is, such as "replicate 1, the worst sheep.min", or undefined when it is the only one. */
  readonly which: string | undefined;
}

/**
 * The runs that show a candidate: when it is judged by its worst replicate, each run that decided an objective, and its first run otherwise.
 * @param experiment - The experiment.
 * @param records - The runs told so far.
 * @param id - The candidate.
 * @returns The runs, the one that decided the first objective before the others; none when the candidate has no run.
 */
export function shownRuns(
  experiment: Pick<Experiment, "aggregate" | "objectives" | "replicates">,
  records: readonly EvaluationRecord[],
  id: number,
): ShownRun[] {
  const runs = records
    .filter((record) => record.candidate.id === id)
    .toSorted((a, b) => a.replicate - b.replicate);
  const [first] = runs;
  if (first === undefined) {
    return [];
  }
  if (experiment.replicates < 2) {
    return [{ run: first, which: undefined }];
  }
  if (experiment.aggregate !== "worst") {
    return [{ run: first, which: `replicate ${String(first.replicate)}` }];
  }
  const decided = new Map<EvaluationRecord, string[]>();
  for (const objective of experiment.objectives) {
    const run = worstRun(runs, objective);
    if (run !== undefined) {
      decided.set(run, [...(decided.get(run) ?? []), objective.name]);
    }
  }

  return [...decided].map(([run, names]) => ({
    run,
    which: `replicate ${String(run.replicate)}, the worst ${listed(names)}`,
  }));
}
