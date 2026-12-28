import { DEFAULT_BASELINE_TICKS } from "@mearman/motes-wasm/model";
import type { ModelReference } from "@mearman/motes/web";
import type {
  Aggregate,
  AnalysisOptions,
  MethodSpec,
  ObjectiveSpec,
  Observation,
  ParameterSpace,
  ParameterSpec,
  ParameterValue,
  RangeSpec,
  SearcherSpec,
  SearchOptions,
  Subject,
  Values,
} from "@mearman/motes-wasm";

/** A shard of a search: `index` of `count`, both counted from one, as `motes search --shard i/n`. */
export interface ShardSpec {
  readonly index: number;
  readonly count: number;
}

/** A sensitivity analysis of one metric over the experiment's varied parameters. */
export interface SensitivitySpec {
  readonly metric: string;
  readonly method: MethodSpec;
}

/** The model an experiment searches: the id of one the engine registers, or a document or code as a run link carries it, which the page runs as a program. */
export type ExperimentModel = string | Exclude<ModelReference, { readonly kind: "id" }>;

/** What an experiment needs to know of its model: what names it and the parameters it declares. */
export interface SearchedModel {
  readonly reference: ExperimentModel;
  readonly parameters: ParameterSpace;
  /** The value of each parameter when none is chosen. */
  readonly defaults: Values;
  /** The ticks the model names as its baseline, or undefined for one that names none. */
  readonly baselineTicks: number | undefined;
}

/**
 * Everything an experiment is: the model, which parameters vary over which ranges and which are held at a value, the objectives, the searcher and its settings, the budget, replicates, search seed, batch size, shard and the ticks each run lasts, and the sensitivity analysis it offers. Two equal experiments give the same log.
 */
export interface Experiment {
  readonly model: ExperimentModel;
  /** The parameters held at a value. */
  readonly values: Values;
  /** The parameters varied, each over a range within its declared one. */
  readonly ranges: Readonly<Record<string, RangeSpec>>;
  /** The ticks a run lasts before its metrics are read. */
  readonly ticks: number;
  /** When each run is also sampled on its way, which gives every metric its statistics; absent when it is not. */
  readonly observe?: Observation;
  readonly objectives: readonly ObjectiveSpec[];
  readonly searcher: SearcherSpec;
  /** The most model runs to spend; a candidate costs `replicates` of them. */
  readonly budget: number;
  readonly replicates: number;
  /** How the replicates of a candidate become the value of each objective; their mean when absent. */
  readonly aggregate?: Aggregate;
  readonly seed: number;
  readonly batchSize: number;
  readonly shard: ShardSpec;
  readonly sensitivity: SensitivitySpec;
}

/** The searchers, by the name the engine knows each by, with a label and whether it optimises several objectives. */
export const SEARCHERS: readonly {
  readonly name: SearcherSpec["name"];
  readonly label: string;
  readonly multiObjective: boolean;
}[] = [
  { label: "Grid", multiObjective: true, name: "grid" },
  { label: "Random", multiObjective: true, name: "random" },
  { label: "Latin hypercube", multiObjective: true, name: "latin-hypercube" },
  { label: "Sobol sequence", multiObjective: true, name: "sobol" },
  { label: "Simulated annealing", multiObjective: false, name: "annealing" },
  { label: "Genetic algorithm", multiObjective: false, name: "genetic" },
  { label: "NSGA-II", multiObjective: true, name: "nsga2" },
  { label: "CMA-ES", multiObjective: false, name: "cmaes" },
  { label: "Bayesian optimisation", multiObjective: false, name: "bayesian" },
];

/** The library's batch size, which the command line also defaults to. */
export const DEFAULT_BATCH_SIZE = 8;
/** The model runs a new experiment spends. */
export const DEFAULT_BUDGET = 24;
/** The parameters a new experiment varies: the first numeric ones the model declares. */
const VARIED_BY_DEFAULT = 2;
/** The levels and trajectories of a new experiment's Morris analysis. */
const MORRIS_LEVELS = 4;
const MORRIS_TRAJECTORIES = 4;
/** The whole search, unsharded. */
export const WHOLE: ShardSpec = { count: 1, index: 1 };

/**
 * The declaration of a varied parameter narrowed to the range searched, keeping its kind, scale and unit.
 * @param name - The parameter.
 * @param spec - The model's declaration.
 * @param range - The range the experiment searches.
 * @returns The narrowed declaration.
 * @throws RangeError when the range is not within the declared one.
 */
function narrowed(name: string, spec: ParameterSpec, range: RangeSpec): ParameterSpec {
  if (spec.kind === "choice" && "choices" in range) {
    const stray = range.choices.find((choice) => !spec.choices.includes(choice));
    if (stray !== undefined) {
      throw new RangeError(`The parameter ${name} has no choice ${String(stray)}.`);
    }

    return { choices: range.choices, kind: "choice" };
  }
  if (spec.kind !== "choice" && "min" in range) {
    if (range.min < spec.min || range.max > spec.max) {
      throw new RangeError(
        `The parameter ${name} is searched from ${String(range.min)} to ${String(range.max)}, but the model declares it from ${String(spec.min)} to ${String(spec.max)}.`,
      );
    }

    return { ...spec, max: range.max, min: range.min };
  }
  throw new RangeError(`The range of the parameter ${name} is not of the kind the model declares.`);
}

/**
 * The parameters an experiment varies, each narrowed to the range searched, in the order the model declares them: the order the engine draws a candidate's values in, which an experiment read from a link no longer holds.
 * @param experiment - The experiment.
 * @param parameters - The parameters its model declares.
 * @returns The space searched.
 * @throws RangeError when the experiment names a parameter the model does not declare or a range outside its declared one.
 */
export function searchedSpace(
  experiment: Pick<Experiment, "ranges" | "values">,
  parameters: ParameterSpace,
): ParameterSpace {
  const stray = [...Object.keys(experiment.ranges), ...Object.keys(experiment.values)].find(
    (name) => !Object.hasOwn(parameters, name),
  );
  if (stray !== undefined) {
    throw new RangeError(`The model has no parameter ${stray}.`);
  }

  return Object.fromEntries(
    Object.entries(parameters).flatMap(([name, spec]) => {
      const range = experiment.ranges[name];

      return range === undefined ? [] : [[name, narrowed(name, spec, range)]];
    }),
  );
}

/**
 * What the engine searches for an experiment: a registered model it runs itself, or the space of a program's parameters, whose runs the page's workers perform.
 * @param experiment - The experiment.
 * @param model - Its model.
 * @returns The subject.
 * @throws RangeError as {@link searchedSpace}, for a program.
 */
function subjectOf(experiment: Experiment, model: Pick<SearchedModel, "parameters">): Subject {
  return typeof experiment.model === "string"
    ? {
        model: experiment.model,
        ranges: experiment.ranges,
        ticks: experiment.ticks,
        values: experiment.values,
        ...(experiment.observe === undefined ? {} : { observe: experiment.observe }),
      }
    : { space: searchedSpace(experiment, model.parameters) };
}

/**
 * The search the engine runs for an experiment, in the shape `createSearch` and, for a registered model, `evaluateRun` take.
 * @param experiment - The experiment.
 * @param model - Its model.
 * @returns Its search options.
 * @throws RangeError for a program's experiment that does not fit the parameters it declares; the engine checks a registered model's.
 */
export function searchOptions(
  experiment: Experiment,
  model: Pick<SearchedModel, "parameters">,
): SearchOptions {
  return {
    ...subjectOf(experiment, model),
    ...(experiment.aggregate === undefined ? {} : { aggregate: experiment.aggregate }),
    batchSize: experiment.batchSize,
    budget: experiment.budget,
    objectives: experiment.objectives,
    replicates: experiment.replicates,
    searcher: experiment.searcher,
    seed: experiment.seed,
    shard: experiment.shard,
  };
}

/**
 * The sensitivity analysis the engine runs for an experiment, in the shape `createAnalysis` takes: over the experiment's varied parameters with its replicates, seed and ticks, and the experiment's shard of the design's runs.
 * @param experiment - The experiment.
 * @param model - Its model.
 * @param shard - The shard of the design to keep; the experiment's own when absent.
 * @returns Its analysis options.
 * @throws RangeError as {@link searchOptions}.
 */
export function analysisOptions(
  experiment: Experiment,
  model: Pick<SearchedModel, "parameters">,
  shard: ShardSpec = experiment.shard,
): AnalysisOptions {
  return {
    ...subjectOf(experiment, model),
    method: experiment.sensitivity.method,
    metric: experiment.sensitivity.metric,
    replicates: experiment.replicates,
    seed: experiment.seed,
    shard,
  };
}

/**
 * The full range of a declared parameter.
 * @param spec - The parameter's declaration.
 * @returns Its whole range, or every choice.
 */
export function fullRange(spec: ParameterSpec): RangeSpec {
  return spec.kind === "choice" ? { choices: spec.choices } : { max: spec.max, min: spec.min };
}

/**
 * A new experiment on a model: its first numeric parameters varied over their declared ranges, the others held at their defaults, the first metric minimised by a random search over runs of its baseline ticks, or of the baseline the model API gives a model that names none.
 * @param model - The model.
 * @param metrics - The names of the metrics the model reports, in order.
 * @returns The experiment.
 */
export function defaultExperiment(model: SearchedModel, metrics: readonly string[]): Experiment {
  const numeric = Object.entries(model.parameters)
    .filter(([, spec]) => spec.kind !== "choice")
    .slice(0, VARIED_BY_DEFAULT)
    .map(([name]) => name);
  const ranges: Record<string, RangeSpec> = {};
  const values: Record<string, ParameterValue> = {};
  for (const [name, spec] of Object.entries(model.parameters)) {
    const fallback = model.defaults[name];
    if (numeric.includes(name)) {
      ranges[name] = fullRange(spec);
    } else if (fallback !== undefined) {
      values[name] = fallback;
    }
  }
  const [metric = ""] = metrics;

  return {
    batchSize: DEFAULT_BATCH_SIZE,
    budget: DEFAULT_BUDGET,
    model: model.reference,
    objectives: [{ direction: "minimise", name: metric }],
    ranges,
    replicates: 1,
    searcher: { name: "random" },
    seed: 1,
    sensitivity: {
      method: { levels: MORRIS_LEVELS, name: "morris", trajectories: MORRIS_TRAJECTORIES },
      metric,
    },
    shard: WHOLE,
    ticks: model.baselineTicks ?? DEFAULT_BASELINE_TICKS,
    values,
  };
}

/**
 * Whether a searcher optimises one objective only.
 * @param searcher - The searcher.
 * @returns True for annealing, the genetic algorithm, CMA-ES and Bayesian optimisation.
 */
export function singleObjective(searcher: SearcherSpec): boolean {
  return !SEARCHERS.some((entry) => entry.name === searcher.name && entry.multiObjective);
}

/**
 * What is wrong with an experiment before the engine sees it, phrased for the form: the checks the command line makes on its flags, and that the model reports a metric at all.
 * @param experiment - The experiment.
 * @param metrics - The metrics the model reports.
 * @returns Each problem, empty when there is none.
 */
export function problems(experiment: Experiment, metrics: readonly string[]): string[] {
  const found: string[] = [];
  if (metrics.length === 0) {
    found.push("The model reports no metric, so there is nothing to search for: add one to it.");
  }
  if (Object.keys(experiment.ranges).length === 0) {
    found.push("Vary at least one parameter.");
  }
  if (experiment.objectives.length === 0) {
    found.push("Choose at least one objective.");
  }
  if (singleObjective(experiment.searcher) && experiment.objectives.length > 1) {
    found.push(
      `This searcher optimises one objective, but ${String(experiment.objectives.length)} are chosen.`,
    );
  }
  const names = experiment.objectives.map((objective) => objective.name);
  if (new Set(names).size !== names.length) {
    found.push("An objective appears twice.");
  }
  const analysed = experiment.sensitivity.metric;
  const unknown = [...new Set([...names, analysed])].filter((name) => !metrics.includes(name));
  if (metrics.length > 0 && unknown.length > 0) {
    found.push(
      `The runs report no ${listed(unknown)}: choose another metric, or observe the runs for its statistics.`,
    );
  }
  if (experiment.observe !== undefined && experiment.observe.every < 1) {
    found.push("Leave at least 1 tick between samples.");
  }
  if (experiment.observe !== undefined && experiment.observe.from > experiment.ticks) {
    found.push(
      `A run of ${String(experiment.ticks)} ticks cannot be observed from tick ${String(experiment.observe.from)}.`,
    );
  } else if (
    experiment.observe !== undefined &&
    experiment.ticks - experiment.observe.from < experiment.observe.every
  ) {
    found.push(
      `A run of ${String(experiment.ticks)} ticks is sampled only once, at tick ${String(experiment.observe.from)}, and a statistic needs 2 samples or more: start earlier or leave fewer ticks between samples.`,
    );
  }
  if (experiment.replicates < 1) {
    found.push("Run each candidate at least once.");
  } else if (experiment.replicates < 2 && experiment.aggregate === "worst") {
    found.push(
      "One replicate is both the worst and the mean: run 2 replicates or more, or judge by the mean.",
    );
  }
  if (experiment.budget < experiment.replicates) {
    found.push(
      `A budget of ${String(experiment.budget)} cannot pay for one candidate of ${String(experiment.replicates)} replicates.`,
    );
  }
  if (experiment.batchSize < 1) {
    found.push("The batch size must be at least 1.");
  }
  if (experiment.shard.index < 1 || experiment.shard.index > experiment.shard.count) {
    found.push("The shard must be i of n with i between 1 and n.");
  }

  return found;
}

/** A `motes search` command for an experiment, and the settings it cannot express. */
export interface CommandLine {
  readonly command: string;
  /** Settings of the experiment with no `motes search` flag, so the command runs a different search when any is listed. */
  readonly unsupported: readonly string[];
}

/** Joins a list as a sentence does. */
const LIST = new Intl.ListFormat("en-GB", { type: "conjunction" });

/**
 * A list as it reads in a sentence, such as the settings a command line has no flag for.
 * @param items - The items, in order.
 * @returns The items with commas between them and "and" before the last.
 */
export function listed(items: readonly string[]): string {
  return LIST.format(items);
}

/** The flag of each searcher setting the command line has; the others have none. */
const SEARCHER_FLAGS: Readonly<Record<string, string>> = {
  finalTemperature: "--final-temperature",
  initialTemperature: "--initial-temperature",
  levels: "--levels",
  populationSize: "--population",
  stepSize: "--step-size",
};

/**
 * The `motes search` command for an experiment, for a reader who wants it on the command line, with the settings that have no flag named rather than dropped.
 * @param experiment - The experiment.
 * @param base - The app's address, put before the links the command writes, so its log is the page's download.
 * @returns The command and the settings it cannot express, or undefined for an experiment on a model of the user's own, which the command line, running registered models by their id, does not have.
 */
export function commandLine(experiment: Experiment, base: string): CommandLine | undefined {
  if (typeof experiment.model !== "string") {
    return undefined;
  }
  const words = [
    "motes",
    "search",
    experiment.model,
    "--searcher",
    cliSearcher(experiment.searcher),
  ];
  const unsupported: string[] = [];
  for (const [name, value] of Object.entries(experiment.values)) {
    words.push("--param", `${name}=${String(value)}`);
  }
  for (const [name, range] of Object.entries(experiment.ranges)) {
    const text =
      "choices" in range
        ? range.choices.map(String).join(",")
        : `${String(range.min)}:${String(range.max)}`;
    words.push("--param-range", `${name}=${text}`);
  }
  for (const objective of experiment.objectives) {
    words.push(
      "--objective",
      `${objective.name}:${objective.direction === "minimise" ? "min" : "max"}`,
    );
    if (objective.bound !== undefined) {
      words.push("--bound", `${objective.name}=${String(objective.bound)}`);
    }
  }
  for (const [key, value] of Object.entries(experiment.searcher)) {
    const flag = SEARCHER_FLAGS[key];
    if (key === "name") {
      continue;
    }
    if (flag === undefined || typeof value !== "number") {
      unsupported.push(`the searcher setting ${key}`);
    } else {
      words.push(flag, String(value));
    }
  }
  if (experiment.observe !== undefined) {
    const { every, from } = experiment.observe;
    words.push("--observe", `${String(from)}:${String(every)}`);
  }
  if (experiment.aggregate !== undefined) {
    words.push("--aggregate", experiment.aggregate);
  }
  words.push(
    "--budget",
    String(experiment.budget),
    "--replicates",
    String(experiment.replicates),
    "--seed",
    String(experiment.seed),
    "--ticks",
    String(experiment.ticks),
    "--batch-size",
    String(experiment.batchSize),
    "--shard",
    `${String(experiment.shard.index)}/${String(experiment.shard.count)}`,
    "--base-url",
    base,
  );

  return { command: words.join(" "), unsupported };
}

/** The command line's names of the searchers, where they differ from the engine's. */
function cliSearcher(searcher: SearcherSpec): string {
  return searcher.name === "latin-hypercube" ? "lhs" : searcher.name;
}
