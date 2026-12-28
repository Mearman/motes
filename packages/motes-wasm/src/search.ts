import { engine } from "./engine.ts";
import { toEngineJson } from "./json.ts";
import type { Metrics, ParameterSpace, ParameterValue, Values } from "./models.ts";

/** A narrower range of a model parameter: an interval for a real or integer parameter (keeping its scale and unit), or a list of choices. */
export type RangeSpec =
  { readonly min: number; readonly max: number } | { readonly choices: readonly ParameterValue[] };

/** When a run is also sampled on its way: at tick `from` and every `every` ticks after it, up to its last. Each metric then gains statistics over the samples, named after it: `alive.min`, `alive.max`, `alive.mean`, `alive.sd`, `alive.start`, `alive.drift` (the mean of the later half less that of the earlier) and `alive.crossings` (the passes through the mean). */
export interface Observation {
  readonly from: number;
  /** At least one. */
  readonly every: number;
}

/** How a candidate's replicates become the value of an objective: their mean, or the worst of them in the objective's direction, which makes a bound hold at every seed. */
export type Aggregate = "mean" | "worst";

/** What is searched or analysed: a registered model (with some parameters fixed and others ranged) or a space whose runs the caller evaluates. */
export type Subject =
  | {
      /** A registered model's id. */
      readonly model: string;
      /** Parameters held at a value rather than searched. */
      readonly values?: Values;
      /** Narrower ranges of the parameters searched; every parameter not in `values` when absent. */
      readonly ranges?: Readonly<Record<string, RangeSpec>>;
      /** The ticks each run lasts; the model's baseline ticks when absent. */
      readonly ticks?: number;
      /** When each run is also sampled on its way; never when absent. */
      readonly observe?: Observation;
    }
  | {
      /** The parameters; every run is evaluated by the caller. */
      readonly space: ParameterSpace;
    };

/** An objective: a metric to minimise or maximise, optionally a constraint that it stays on the right side of `bound`. */
export interface ObjectiveSpec {
  readonly name: string;
  readonly direction: "minimise" | "maximise";
  readonly bound?: number;
}

/** An objective as a search's options take it: `min` and `max`, the command line's spellings, are accepted too. */
export type ObjectiveRequest = Omit<ObjectiveSpec, "direction"> & {
  readonly direction: ObjectiveSpec["direction"] | "min" | "max";
};

/** How parents become children in the evolutionary searchers. */
export interface ReproductionSpec {
  readonly crossoverProbability?: number;
  readonly crossoverIndex?: number;
  readonly mutationProbability?: number;
  readonly mutationIndex?: number;
}

/** The searcher and its settings; an absent setting takes the searcher's default. */
export type SearcherSpec =
  | { readonly name: "grid"; readonly levels?: number | Readonly<Record<string, number>> }
  | { readonly name: "random" }
  | { readonly name: "latin-hypercube"; readonly samples?: number }
  | { readonly name: "sobol"; readonly scramble?: boolean }
  | {
      readonly name: "annealing";
      readonly initialTemperature?: number;
      readonly finalTemperature?: number;
      readonly coolingMoves?: number;
      readonly stepSize?: number;
    }
  | {
      readonly name: "genetic";
      readonly populationSize?: number;
      readonly eliteCount?: number;
      readonly tournamentSize?: number;
      readonly reproduction?: ReproductionSpec;
    }
  | {
      readonly name: "nsga2";
      readonly populationSize?: number;
      readonly reproduction?: ReproductionSpec;
    }
  | {
      readonly name: "cmaes";
      readonly populationSize?: number;
      readonly initialSigma?: number;
      readonly initialMean?: readonly number[];
    }
  | {
      readonly name: "bayesian";
      readonly initialSamples?: number;
      readonly candidateCount?: number;
      readonly localCount?: number;
    };

/** A searcher as a search's options take it: the Latin hypercube is also named `lhs`, as on the command line. */
export type SearcherRequest = SearcherSpec | { readonly name: "lhs"; readonly samples?: number };

/** A search as plain data, the form of the engine's `SearchOptions`. */
export type SearchOptions = Subject & {
  readonly objectives: readonly ObjectiveRequest[];
  readonly searcher: SearcherRequest;
  /** The most runs to spend; a candidate costs `replicates` of them. */
  readonly budget: number;
  /** Runs per candidate, each replicate with the same seed for every candidate; one when absent. */
  readonly replicates?: number;
  /** How the replicates become the value of each objective; their mean when absent. The worst needs two replicates or more. */
  readonly aggregate?: Aggregate;
  readonly seed: number;
  /** Candidates asked for at once; part of what makes a search reproducible. */
  readonly batchSize?: number;
  /** Keep only shard `index` of `count` (from one) of the log, as the command line's `--shard i/n`. */
  readonly shard?: { readonly index: number; readonly count: number };
};

/** A candidate: its id and the values of the parameters searched. */
export interface Candidate {
  readonly id: number;
  readonly values: Values;
}

/** One run to perform: a candidate, which replicate it is and the seed the model receives. */
export interface RunRequest {
  readonly candidate: Candidate;
  readonly replicate: number;
  readonly seed: number;
}

/** One performed run: the run and the metrics the model returned. */
export interface EvaluationRecord extends RunRequest {
  readonly metrics: Metrics;
}

/** A candidate's objectives aggregated over its replicates and oriented so smaller is better. */
export interface Evaluation {
  readonly candidate: Candidate;
  readonly objectives: readonly number[];
}

/** A finished search. */
export interface SearchOutcome {
  /** The runs this shard keeps (every run when unsharded), ordered by candidate then replicate. */
  readonly log: readonly EvaluationRecord[];
  /** One evaluation per candidate; absent for a shard. */
  readonly evaluations?: readonly Evaluation[];
}

/** A search whose runs the caller performs, in any order and anywhere (a pool of Web Workers, say), reproducing the sequential log exactly. It holds memory in the engine until disposed (or garbage-collected). */
export interface Search extends Disposable {
  /** Whether every run has been told. */
  readonly done: boolean;
  /**
   * Hands out runs not yet handed out: none when the search is done or waits for the records of every run out.
   * @param count - The most to hand out; all available when absent.
   */
  ask: (count?: number) => readonly RunRequest[];
  /**
   * Takes back records of runs handed out, in any order and any grouping.
   * @param records - The records.
   */
  tell: (records: readonly EvaluationRecord[]) => void;
  /** Performs and tells every available run of a search over a registered model, returning the records. */
  runBatch: () => readonly EvaluationRecord[];
  /** The outcome, once done. */
  outcome: () => SearchOutcome;
  /** The log as the engine writes it as JSON text, the bytes a digest of the log is taken over. */
  logJson: () => string;
}

/**
 * Performs one run of a model in the caller.
 * @param values - The values of the parameters searched.
 * @param seed - The seed of the run.
 * @returns The metrics.
 */
export type Evaluate = (values: Values, seed: number) => Metrics;

/** How `runSearch` performs and reports runs. */
export interface SearchHooks {
  /** Performs a run; the engine runs the registered model when absent. */
  readonly evaluate?: Evaluate;
  /**
   * Called with each batch of records as it is told.
   * @param records - The batch.
   */
  readonly onBatch?: (records: readonly EvaluationRecord[]) => void;
}

/**
 * Starts a search driven a step at a time.
 * @param options - The search.
 * @returns The search at its start.
 * @throws RangeError for invalid options.
 */
export function createSearch(options: SearchOptions): Search {
  const handle = engine().EngineSearch.create(toEngineJson(options));

  return {
    ask: (count = Number.POSITIVE_INFINITY) => handle.ask(count),
    get done() {
      return handle.done;
    },
    logJson: () => handle.logJson(),
    outcome: () => handle.outcome(),
    runBatch: () => handle.runBatch(),
    [Symbol.dispose]: () => {
      handle.free();
    },
    tell: (records) => {
      handle.tell(toEngineJson(records));
    },
  };
}

/**
 * Performs runs with a caller's function.
 * @param runs - The runs.
 * @param evaluate - The function.
 * @returns The records.
 */
function perform(runs: readonly RunRequest[], evaluate: Evaluate): EvaluationRecord[] {
  return runs.map((run) => ({ ...run, metrics: evaluate(run.candidate.values, run.seed) }));
}

/**
 * Runs a search to the end in this thread.
 * @param options - The search.
 * @param hooks - How runs are performed and reported.
 * @returns The log and evaluations.
 * @throws RangeError for invalid options or a run the engine refuses.
 */
export function runSearch(options: SearchOptions, hooks: SearchHooks = {}): SearchOutcome {
  const search = createSearch(options);
  try {
    while (!search.done) {
      let records: readonly EvaluationRecord[] = [];
      if (hooks.evaluate === undefined) {
        records = search.runBatch();
      } else {
        records = perform(search.ask(), hooks.evaluate);
        search.tell(records);
      }
      hooks.onBatch?.(records);
    }

    return search.outcome();
  } finally {
    search[Symbol.dispose]();
  }
}

/**
 * Performs one run of a search over a registered model, as a worker of a pool does with the plain options and run it was sent.
 * @param options - The search.
 * @param run - The run.
 * @returns Its record.
 * @throws RangeError for options without a model or a run the model refuses.
 */
export function evaluateRun(options: SearchOptions, run: RunRequest): EvaluationRecord {
  return engine().evaluateRun(toEngineJson(options), toEngineJson(run));
}

/**
 * Merges the logs of every shard of one search into the unsharded log.
 * @param logs - The shards' logs.
 * @returns The whole log.
 * @throws RangeError for a gap or a duplicate.
 */
export function mergeLogs(
  logs: readonly (readonly EvaluationRecord[])[],
): readonly EvaluationRecord[] {
  return engine().mergeLogs(toEngineJson(logs));
}

/** A run of a registered model: what a share link opens. */
export interface ModelRun {
  /** The model's id. */
  readonly model: string;
  /** Values over the model's defaults. */
  readonly values: Values;
  /** The seed of the run. */
  readonly seed: number;
  /** The tick the link opens at. */
  readonly tick: number;
}

/**
 * The share link that opens a run of a registered model in the web app: the text `motes link` prints for the same model, values, seed and tick, from the Rust encoder the command line calls.
 * @param run - The run.
 * @param baseUrl - The app's address, put before the fragment; the fragment from `#/run/` alone when absent.
 * @returns The link.
 * @throws RangeError for an unknown model, a value it refuses, or a seed or tick that is not a whole number in range.
 */
export function shareLink(run: ModelRun, baseUrl?: string): string {
  return engine().shareLink(toEngineJson(run), baseUrl);
}

/**
 * The share link of one run of a search or analysis over a registered model: the `link` `motes search` writes in the run's row, opening it at the tick the runs last.
 * @param options - The search's or analysis's options.
 * @param record - The run's record.
 * @param baseUrl - The app's address, put before the fragment; the fragment from `#/run/` alone when absent.
 * @returns The link.
 * @throws RangeError for options without a model or a record the model refuses.
 */
export function recordLink(
  options: SearchOptions | AnalysisOptions,
  record: EvaluationRecord,
  baseUrl?: string,
): string {
  return engine().recordLink(toEngineJson(options), toEngineJson(record), baseUrl);
}

/**
 * The share link of every record of a search or analysis over a registered model, in order, as {@link recordLink} gives each.
 * @param options - The search's or analysis's options.
 * @param records - The records, such as a search's log.
 * @param baseUrl - The app's address, put before every fragment; the fragments alone when absent.
 * @returns One link per record.
 * @throws RangeError for options without a model or a record the model refuses.
 */
export function recordLinks(
  options: SearchOptions | AnalysisOptions,
  records: readonly EvaluationRecord[],
  baseUrl?: string,
): readonly string[] {
  return engine().recordLinks(toEngineJson(options), toEngineJson(records), baseUrl);
}

/** The mean and spread of one metric over a candidate's replicates, as the library's `summarise` gives them. */
export interface ReplicateSummary {
  /** The number of replicates. */
  readonly count: number;
  /** The arithmetic mean. */
  readonly mean: number;
  /** The unbiased sample variance. */
  readonly variance: number;
  /** The standard error of the mean. */
  readonly standardError: number;
  /** The 95% confidence interval of the mean: Student's t up to 30 degrees of freedom, the normal quantile beyond. */
  readonly interval: readonly [number, number];
}

/** A candidate whose every replicate is in a log. */
export interface CandidateSummary {
  /** The candidate. */
  readonly candidate: Candidate;
  /** Each metric averaged over the replicates, by name in sorted order. */
  readonly metrics: Metrics;
  /** The objectives the searcher is told: aggregated over the replicates, oriented so smaller is better, and penalised when a bound is broken. */
  readonly objectives: readonly number[];
  /** Whether every objective's bound holds. */
  readonly feasible: boolean;
  /** The non-dominated front the candidate is on among the summarised candidates, from zero (the Pareto front). */
  readonly rank: number;
  /** Each metric's replicate summary; empty with a single replicate. */
  readonly replicates: Readonly<Record<string, ReplicateSummary>>;
}

/** The complete candidates of a log, in id order, and the runs of incomplete candidates left out. */
export interface LogSummary {
  readonly candidates: readonly CandidateSummary[];
  readonly pending: number;
}

/**
 * Summarises the candidates of a search's log whose every replicate is known, with the library's averaging, objective orientation and bound penalty, replicate confidence intervals and non-dominated sort. The log may hold any subset of the search's records, in any order, so a host can show a search while it runs.
 * @param options - The search the records belong to; its objectives and replicates are read.
 * @param records - Records of the search.
 * @returns The summary.
 * @throws RangeError for invalid objectives, a duplicated record, or a missing or non-finite objective metric.
 */
export function summariseLog(
  options: SearchOptions,
  records: readonly EvaluationRecord[],
): LogSummary {
  return engine().summariseLog(toEngineJson(options), toEngineJson(records));
}

/**
 * The metrics of an observed run the caller performed: those read at its end with each one's statistics over the samples, to the bit as the engine's own observed runs report them.
 * @param samples - The metrics read on the way, in order; at least one.
 * @param last - The metrics read at the end.
 * @returns The metrics and their statistics, by name in sorted order.
 * @throws RangeError when there are no samples or one lacks a metric.
 */
export function observedMetrics(samples: readonly Metrics[], last: Metrics): Metrics {
  return engine().observedMetrics(toEngineJson(samples), toEngineJson(last));
}

/**
 * The names an observed run reports for the metrics a model reports.
 * @param metrics - The model's metrics.
 * @returns Each metric and its statistics, sorted.
 */
export function observedNames(metrics: readonly string[]): readonly string[] {
  return engine().observedNames(toEngineJson(metrics));
}

/**
 * When to observe a run of so many ticks, when nothing more is known of it: the first fifth, in which most models still show how they were set up, is left out, and the rest is sampled about twenty times.
 * @param ticks - The ticks the run lasts.
 * @returns The observation, which {@link runSearch} accepts for a run of one or more ticks.
 * @throws RangeError when the ticks are not a whole number of 0 or more.
 */
export function suggestedObservation(ticks: number): Observation {
  return engine().suggestedObservation(toEngineJson(ticks));
}

/** A sensitivity method and its settings. */
export type MethodSpec =
  | { readonly name: "morris"; readonly levels: number; readonly trajectories: number }
  | { readonly name: "sobol"; readonly samples: number; readonly resamples?: number };

/** A sensitivity analysis as plain data. */
export type AnalysisOptions = Subject & {
  /** The metric analysed. */
  readonly metric: string;
  /** Runs per design point, averaged; one when absent. */
  readonly replicates?: number;
  readonly seed: number;
  readonly method: MethodSpec;
  /** Keep only shard `index` of `count` (from one) of the design's runs, as the command line's `--shard i/n`. */
  readonly shard?: { readonly index: number; readonly count: number };
};

/** An index and its bootstrap interval. */
export interface Estimate {
  readonly value: number;
  readonly interval: readonly [number, number];
}

/** The indices of an analysis, keyed by parameter name. */
export type AnalysisOutcome =
  | {
      readonly method: "morris";
      readonly parameters: Readonly<
        Record<
          string,
          {
            readonly mu: number;
            readonly muStar: number;
            readonly sigma: number;
            readonly effects: readonly number[];
          }
        >
      >;
    }
  | {
      readonly method: "sobol";
      readonly parameters: Readonly<
        Record<string, { readonly firstOrder: Estimate; readonly total: Estimate }>
      >;
      /** The variance of the metric over the base samples. */
      readonly variance: number;
    };

/** An analysis whose runs the caller performs. */
export interface Analysis {
  /** Every run of the design, or those of the shard the options name. */
  readonly runs: readonly RunRequest[];
  /**
   * The indices from the record of every run of the whole design, in any order: the records of every shard, put together, for a sharded analysis.
   * @param records - The records.
   */
  finish: (records: readonly EvaluationRecord[]) => AnalysisOutcome;
}

/**
 * Starts an analysis whose runs the caller performs.
 * @param options - The analysis.
 * @returns Its runs and the step that turns their records into indices.
 * @throws RangeError for invalid options.
 */
export function createAnalysis(options: AnalysisOptions): Analysis {
  const request = toEngineJson(options);

  return {
    finish: (records) => engine().analysisFinish(request, toEngineJson(records)),
    runs: engine().analysisRuns(request),
  };
}

/**
 * Runs a sensitivity analysis to the end in this thread.
 * @param options - The analysis.
 * @param evaluate - Performs a run; the engine runs the registered model when absent.
 * @returns The indices.
 * @throws RangeError for invalid options or a run the engine refuses.
 */
export function analyseSensitivity(options: AnalysisOptions, evaluate?: Evaluate): AnalysisOutcome {
  if (evaluate === undefined) {
    return engine().runModelAnalysis(toEngineJson(options));
  }
  const analysis = createAnalysis(options);

  return analysis.finish(perform(analysis.runs, evaluate));
}

/**
 * Performs the runs of the shard of a sensitivity analysis that the options name, or all of them without one, in this thread.
 * @param options - The analysis, with the shard in `shard`.
 * @param evaluate - Performs a run; the engine runs the registered model when absent.
 * @returns The records of the shard's runs, in design order.
 * @throws RangeError for invalid options or a run the engine refuses.
 */
export function analyseShard(
  options: AnalysisOptions,
  evaluate?: Evaluate,
): readonly EvaluationRecord[] {
  if (evaluate === undefined) {
    return engine().runModelAnalysisShard(toEngineJson(options));
  }

  return perform(createAnalysis(options).runs, evaluate);
}

/**
 * Merges the logs of the shards of one sensitivity analysis into its indices, which are those of the unsharded analysis.
 * @param options - The analysis, with or without a shard.
 * @param logs - The records each shard returned.
 * @returns The indices.
 * @throws RangeError for a gap or a duplicate, or records that are not the design's runs.
 */
export function mergeAnalysisLogs(
  options: AnalysisOptions,
  logs: readonly (readonly EvaluationRecord[])[],
): AnalysisOutcome {
  return engine().mergeAnalysisLogs(toEngineJson(options), toEngineJson(logs));
}
