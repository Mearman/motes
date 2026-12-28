import { observedNames, suggestedObservation } from "@mearman/motes-wasm";
import type { Observation } from "@mearman/motes-wasm";
import type { Experiment } from "./experiment.ts";

/** What each statistic of an observed metric says, in the words its choice in a list carries and those that explain it. */
export const STATISTICS: Readonly<
  Record<string, { readonly brief: string; readonly meaning: string }>
> = {
  crossings: {
    brief: "swings through its mean",
    meaning: "how many times it passes through its mean, which counts the swings of a cycle",
  },
  drift: {
    brief: "later less earlier",
    meaning: "the mean of the later half of the samples less that of the earlier half",
  },
  max: { brief: "largest", meaning: "the largest sample" },
  mean: { brief: "average", meaning: "the average of the samples" },
  min: { brief: "smallest", meaning: "the smallest sample" },
  sd: {
    brief: "spread",
    meaning: "the standard deviation: how far the samples lie from their mean",
  },
  start: { brief: "first sample", meaning: "the first sample" },
};

/** A metric a model reports, with every name an objective may read it by. */
export interface MetricGroup {
  readonly metric: string;
  /** The metric itself first, then its statistics when the runs are observed. */
  readonly choices: readonly { readonly name: string; readonly label: string }[];
}

/**
 * The names of a metric's statistics in an observed run.
 * @param metric - The metric.
 * @returns The names, in order.
 */
function statisticNames(metric: string): readonly string[] {
  return observedNames([metric]).filter((name) => name !== metric);
}

/**
 * The metrics the runs of an experiment report, each with its statistics and what each says when the runs are observed.
 * @param reported - The metrics the model reports, in order.
 * @param observed - Whether the runs are observed.
 * @returns A group for each metric.
 */
export function metricGroups(reported: readonly string[], observed: boolean): MetricGroup[] {
  return reported.map((metric) => ({
    choices: observed
      ? [
          { label: `${metric} (at the end)`, name: metric },
          ...statisticNames(metric).map((name) => {
            const said = STATISTICS[name.slice(metric.length + 1)];

            return { label: said === undefined ? name : `${name} (${said.brief})`, name };
          }),
        ]
      : [{ label: metric, name: metric }],
    metric,
  }));
}

/**
 * Which of the metrics of an observed run are statistics of another.
 * @param names - The metrics the run reports.
 * @returns Those that are statistics.
 */
export function statisticsAmong(names: readonly string[]): ReadonlySet<string> {
  const statistics = new Set(names.flatMap(statisticNames));

  return new Set(names.filter((name) => statistics.has(name)));
}

/**
 * An experiment whose runs last another number of ticks. The window its runs are observed over follows when it is the one suggested for the length they had, so one the user never set suits the new length, and one they did set is kept.
 * @param experiment - The experiment.
 * @param ticks - The ticks each run is to last.
 * @returns The experiment with the new length.
 */
export function withTicks(experiment: Experiment, ticks: number): Experiment {
  const { observe } = experiment;
  if (observe === undefined || !suggested(observe, experiment.ticks)) {
    return { ...experiment, ticks };
  }

  return { ...experiment, observe: suggestedObservation(ticks), ticks };
}

/**
 * Whether an observation is the one suggested for a run's length.
 * @param observe - The observation.
 * @param ticks - The ticks the run lasts.
 * @returns True when it is.
 */
export function suggested(observe: Observation, ticks: number): boolean {
  const { every, from } = suggestedObservation(ticks);

  return observe.every === every && observe.from === from;
}

/** The samples an observation takes of a run. */
export interface Samples {
  readonly count: number;
  /** The tick of the last one. */
  readonly last: number;
}

/**
 * The samples an observation takes of a run.
 * @param observe - The observation, whose ticks between samples are 1 or more and whose first tick is one of the run's.
 * @param ticks - The ticks the run lasts.
 * @returns How many there are and when the last is taken.
 */
export function samplesOf(observe: Observation, ticks: number): Samples {
  const steps = Math.floor((ticks - observe.from) / observe.every);

  return { count: steps + 1, last: observe.from + steps * observe.every };
}
