import type {
  AnalysisOptions,
  MethodSpec,
  ModelDefinition,
  ObjectiveSpec,
  ParameterSpec,
  ParameterValue,
  RangeSpec,
  SearcherSpec,
  SearchOptions,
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

/**
 * Everything an experiment is: the model, which parameters vary over which ranges and which are held at a value, the objectives, the searcher and its settings, the budget, replicates, search seed, batch size, shard and the ticks each run lasts, and the sensitivity analysis it offers. Two equal experiments give the same log.
 */
export interface Experiment {
  /** The registered model's id. */
  readonly model: string;
  /** The parameters held at a value. */
  readonly values: Values;
  /** The parameters varied, each over a range within its declared one. */
  readonly ranges: Readonly<Record<string, RangeSpec>>;
  /** The ticks a run lasts before its metrics are read. */
  readonly ticks: number;
  readonly objectives: readonly ObjectiveSpec[];
  readonly searcher: SearcherSpec;
  /** The most model runs to spend; a candidate costs `replicates` of them. */
  readonly budget: number;
  readonly replicates: number;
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
 * The search the engine runs for an experiment, in the shape `createSearch` and `evaluateRun` take.
 * @param experiment - The experiment.
 * @returns Its search options.
 */
export function searchOptions(experiment: Experiment): SearchOptions {
  return {
    batchSize: experiment.batchSize,
    budget: experiment.budget,
    model: experiment.model,
    objectives: experiment.objectives,
    ranges: experiment.ranges,
    replicates: experiment.replicates,
    searcher: experiment.searcher,
    seed: experiment.seed,
    shard: experiment.shard,
    ticks: experiment.ticks,
    values: experiment.values,
  };
}

/**
 * The sensitivity analysis the engine runs for an experiment, in the shape `createAnalysis` takes: over the experiment's varied parameters with its replicates, seed and ticks, and the experiment's shard of the design's runs.
 * @param experiment - The experiment.
 * @param shard - The shard of the design to keep; the experiment's own when absent.
 * @returns Its analysis options.
 */
export function analysisOptions(
  experiment: Experiment,
  shard: ShardSpec = experiment.shard,
): AnalysisOptions {
  return {
    method: experiment.sensitivity.method,
    metric: experiment.sensitivity.metric,
    model: experiment.model,
    ranges: experiment.ranges,
    replicates: experiment.replicates,
    seed: experiment.seed,
    shard,
    ticks: experiment.ticks,
    values: experiment.values,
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
 * A new experiment on a model: its first numeric parameters varied over their declared ranges, the others held at their defaults, the first metric minimised by a random search.
 * @param model - The model.
 * @param metrics - The names of the metrics the model reports, in order.
 * @returns The experiment.
 */
export function defaultExperiment(model: ModelDefinition, metrics: readonly string[]): Experiment {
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
    model: model.id,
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
    ticks: model.baselineTicks,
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
 * What is wrong with an experiment before the engine sees it, phrased for the form: the checks the command line makes on its flags.
 * @param experiment - The experiment.
 * @returns Each problem, empty when there is none.
 */
export function problems(experiment: Experiment): string[] {
  const found: string[] = [];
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
  if (experiment.replicates < 1) {
    found.push("Run each candidate at least once.");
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
 * @returns The command and the settings it cannot express.
 */
export function commandLine(experiment: Experiment): CommandLine {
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
      unsupported.push(`the bound on ${objective.name}`);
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
  );

  return { command: words.join(" "), unsupported };
}

/** The command line's names of the searchers, where they differ from the engine's. */
function cliSearcher(searcher: SearcherSpec): string {
  return searcher.name === "latin-hypercube" ? "lhs" : searcher.name;
}
