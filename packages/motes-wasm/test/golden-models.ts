import type * as Motes from "../src/index.ts";
import { bits } from "./golden-worlds.ts";

/**
 * The registered models' baselines and the search goldens of `crates/motes-fixtures`, recomputed through the package's plain-data API: the `baselines`, `search` and `searchNumeric` entries of `crates/motes/tests/golden/v3_manifest.json` (the search and sensitivity entries of the last). Every search runs through the step API with each batch's runs performed in a shuffled order and told back in small groups, as a pool of workers completes them. The module only takes the package as an argument, so the same code runs against the Node build in vitest and the browser build in each engine.
 */

/** The settings of `motes_fixtures::golden::searches`. */
const SEARCH_SEED = 20_260;
const SEARCH_BUDGET = 120;
const SEARCH_REPLICATES = 2;
const SEARCH_BATCH = 5;
const SEARCH_BOUND = 3;
const SEARCH_DIMENSIONS = 3;
const GRID_LEVELS = 4;
const LATIN_SAMPLES = 40;
const ANNEALING = {
  coolingMoves: 60,
  finalTemperature: 0.05,
  initialTemperature: 5,
  stepSize: 0.15,
};
const POPULATION = 8;
/** The objectives of the second NSGA-II search. */
const TWO_OBJECTIVES = 2;
const BIAS_MODULUS = 1000;
const FAR_POINT = 2;
/** The settings of `motes_fixtures::golden::search_numeric`. */
const ROSENBROCK_BOUND = 2.048;
const ROSENBROCK_DIMENSIONS = 2;
const ROSENBROCK_STEEPNESS = 100;
const CMAES = { budget: 160, seed: 3 };
const BAYESIAN = { budget: 12, seed: 2 };
const MULTIMODAL = { max: 1.2, offset: 1.4, slope: 3, wave: 18 };
const NUMERIC_BATCH = 8;
const MORRIS = { levels: 4, trajectories: 8 };
const SOBOL = { resamples: 20, samples: 256 };
const SENSITIVITY_SEED = 1;
const ISHIGAMI = { a: 7, b: 0.1, power: 4 };
const MORRIS_WAVE = 3;
/** The seed of the order runs complete in, and the most records told at once. */
const SHUFFLE_SEED = 99;
const TELL_GROUP = 3;
/** FNV-1a, 64 bits. */
const FNV_OFFSET = 0xcbf2_9ce4_8422_2325n;
const FNV_PRIME = 0x0000_0100_0000_01b3n;
const BYTE_MASK = 0xffn;
const WORD_BITS = 64n;
const HEX = 16;
const HEX_DIGITS = 16;

/** The readout of one agent layer as a baseline holds it: its kind, the number of motes and a digest of each array. */
export interface AgentsEntry {
  readonly kind: string;
  readonly count: number;
  readonly slots: string;
  readonly positions: string;
  readonly colour: string;
  readonly size: string;
  readonly heading: string;
}

/** A model's baseline at one seed: the bits of each metric, the readout of each agent layer and the digest of the snapshot, taken once both are read. */
export interface Baseline {
  readonly metrics: Readonly<Record<string, string>>;
  readonly agents: readonly AgentsEntry[];
  readonly digest: string;
}

/** What the module computes, in the shape of the committed files. */
export interface GoldenModels {
  /** Each model's baselines by id, then by the decimal text of each seed. */
  readonly baselines: Readonly<Record<string, Readonly<Record<string, Baseline>>>>;
  readonly searches: Readonly<Record<string, unknown>>;
  readonly numeric: Readonly<Record<string, unknown>>;
  /** Whether every finished search's plain log equals `JSON.parse` of the engine's log text. */
  readonly logsMatchText: boolean;
}

/**
 * The 64-bit FNV-1a hash of some bytes as 16 hex digits.
 * @param bytes - The bytes.
 * @returns The digest.
 */
export function fnv1a64(bytes: Uint8Array): string {
  let hash = FNV_OFFSET;
  for (const byte of bytes) {
    hash = BigInt.asUintN(Number(WORD_BITS), (hash ^ (BigInt(byte) & BYTE_MASK)) * FNV_PRIME);
  }

  return hash.toString(HEX).padStart(HEX_DIGITS, "0");
}

/**
 * The digest of the little-endian bytes of some doubles.
 * @param values - The doubles.
 * @returns The digest.
 */
export function digestDoubles(values: readonly number[]): string {
  return fnv1a64(new Uint8Array(Float64Array.from(values).buffer));
}

/**
 * A parameter's value as a number.
 * @param value - The value.
 * @returns The number.
 */
function numeric(value: Motes.ParameterValue | undefined): number {
  if (typeof value !== "number") {
    throw new TypeError("the golden searches have only numeric parameters");
  }

  return value;
}

/**
 * The square of a number, rounded once.
 * @param x - The number.
 * @returns `x * x`.
 */
function square(x: number): number {
  return x * x;
}

/**
 * Drives a search to its end through the step API, performing each batch's runs in an order shuffled by `rng` and telling them back in groups.
 * @param motes - The package.
 * @param options - The search.
 * @param evaluate - Performs a run.
 * @param rng - The shuffle's generator.
 * @returns The outcome and the engine's log text.
 */
function drive(
  motes: typeof Motes,
  options: Motes.SearchOptions,
  evaluate: Motes.Evaluate,
  rng: Motes.Rng,
): { outcome: Motes.SearchOutcome; text: string } {
  const search = motes.createSearch(options);
  try {
    while (!search.done) {
      const runs = [...search.ask()];
      for (let index = runs.length - 1; index > 0; index -= 1) {
        const other = rng.nextInt(index + 1);
        const swapped = runs[other];
        const current = runs[index];
        if (swapped !== undefined && current !== undefined) {
          runs[index] = swapped;
          runs[other] = current;
        }
      }
      for (let start = 0; start < runs.length; start += TELL_GROUP) {
        search.tell(
          runs.slice(start, start + TELL_GROUP).map((run) => ({
            ...run,
            metrics: evaluate(run.candidate.values, run.seed),
          })),
        );
      }
    }

    return { outcome: search.outcome(), text: search.logJson() };
  } finally {
    search[Symbol.dispose]();
  }
}

/**
 * The golden searches' model: `near`, the squared distance from the origin plus a bias of the seed, and `far`, the squared distance from (2, 2, 2).
 * @param values - The point.
 * @param seed - The replicate seed.
 * @returns The two metrics.
 */
function nearFar(values: Motes.Values, seed: number): Motes.Metrics {
  let near = (seed % BIAS_MODULUS) / BIAS_MODULUS;
  let far = 0;
  for (const value of Object.values(values)) {
    near += square(numeric(value));
    far += square(numeric(value) - FAR_POINT);
  }

  return { far, near };
}

/**
 * The golden searches' searchers and objective counts, keyed as in the manifest's `search` entry.
 * @returns The searchers.
 */
function searchers(): readonly (readonly [string, Motes.SearcherSpec, number])[] {
  return [
    ["grid", { levels: GRID_LEVELS, name: "grid" }, 1],
    ["random", { name: "random" }, 1],
    ["latin-hypercube", { name: "latin-hypercube", samples: LATIN_SAMPLES }, 1],
    ["sobol", { name: "sobol" }, 1],
    ["annealing", { name: "annealing", ...ANNEALING }, 1],
    ["genetic", { name: "genetic", populationSize: POPULATION }, 1],
    ["nsga2 one objective", { name: "nsga2", populationSize: POPULATION }, 1],
    ["nsga2 two objectives", { name: "nsga2", populationSize: POPULATION }, TWO_OBJECTIVES],
  ];
}

/**
 * A box space with parameters `x0`, `x1`, ... on `[-bound, bound]`.
 * @param dimensions - The number of parameters.
 * @param bound - The half-width.
 * @returns The space.
 */
function box(dimensions: number, bound: number): Motes.ParameterSpace {
  return Object.fromEntries(
    Array.from({ length: dimensions }, (_, index) => [
      `x${String(index)}`,
      { kind: "real", max: bound, min: -bound },
    ]),
  );
}

/**
 * The smallest first objective of a search's evaluations.
 * @param outcome - The search's outcome.
 * @returns The best value.
 */
function best(outcome: Motes.SearchOutcome): number {
  return (outcome.evaluations ?? []).reduce(
    (smallest, evaluation) =>
      Math.min(smallest, evaluation.objectives[0] ?? Number.POSITIVE_INFINITY),
    Number.POSITIVE_INFINITY,
  );
}

/**
 * The digest of the parameter values of every run of a log, in order.
 * @param log - The log.
 * @returns The digest.
 */
function valuesDigest(log: readonly Motes.EvaluationRecord[]): string {
  return digestDoubles(
    log.flatMap((record) => Object.values(record.candidate.values).map(numeric)),
  );
}

/**
 * The unit-cube coordinates of a run of an analysis over `[0, 1]^3`.
 * @param values - The values of `a`, `b` and `c`.
 * @returns The coordinates.
 */
function cube(values: Motes.Values): readonly [number, number, number] {
  return [numeric(values.a), numeric(values.b), numeric(values.c)];
}

/**
 * The numerical searchers' logs and the sensitivity indices, as the manifest's `searchNumeric` entry holds them.
 * @param motes - The package.
 * @param rng - The shuffle's generator.
 * @param matches - Records whether each log equals its engine text.
 * @returns The entries.
 */
function numericEntries(
  motes: typeof Motes,
  rng: Motes.Rng,
  matches: (outcome: Motes.SearchOutcome, text: string) => void,
): Record<string, unknown> {
  const single = [{ direction: "minimise", name: "value" }] as const;
  const logEntry = (outcome: Motes.SearchOutcome): unknown => ({
    evaluations: outcome.evaluations?.length,
    objectives: (outcome.evaluations ?? []).map((evaluation) =>
      bits(evaluation.objectives[0] ?? Number.NaN),
    ),
    valuesDigest: valuesDigest(outcome.log),
  });
  const cmaes = drive(
    motes,
    {
      batchSize: NUMERIC_BATCH,
      objectives: single,
      searcher: { name: "cmaes" },
      space: box(ROSENBROCK_DIMENSIONS, ROSENBROCK_BOUND),
      ...CMAES,
    },
    (values) => {
      const [a, b] = [numeric(values.x0), numeric(values.x1)];
      const valley = square(b - square(a));

      return { value: ROSENBROCK_STEEPNESS * valley + square(1 - a) };
    },
    rng,
  );
  matches(cmaes.outcome, cmaes.text);
  const bayesian = drive(
    motes,
    {
      batchSize: 1,
      objectives: single,
      searcher: { name: "bayesian" },
      space: { x: { kind: "real", max: MULTIMODAL.max, min: 0 } },
      ...BAYESIAN,
    },
    (values) => {
      const x = numeric(values.x);

      return {
        value: -((MULTIMODAL.offset - MULTIMODAL.slope * x) * motes.sin(MULTIMODAL.wave * x)),
      };
    },
    rng,
  );
  matches(bayesian.outcome, bayesian.text);
  const unit = { kind: "real", max: 1, min: 0 } as const;
  const space = { a: unit, b: unit, c: unit };
  const morris = motes.analyseSensitivity(
    { method: { name: "morris", ...MORRIS }, metric: "value", seed: SENSITIVITY_SEED, space },
    (values) => {
      const [a, b, c] = cube(values);

      return { value: a + b * b + motes.sin(MORRIS_WAVE * c) };
    },
  );
  const sobol = motes.analyseSensitivity(
    { method: { name: "sobol", ...SOBOL }, metric: "value", seed: SENSITIVITY_SEED, space },
    (values) => {
      const [x0, x1, x2] = cube(values).map((u) => -Math.PI + 2 * Math.PI * u);
      const first = motes.sin(x0 ?? Number.NaN);
      const second = motes.sin(x1 ?? Number.NaN);

      return {
        value:
          first +
          ISHIGAMI.a * (second * second) +
          ISHIGAMI.b * motes.powInt(x2 ?? Number.NaN, ISHIGAMI.power) * first,
      };
    },
  );
  const estimates = (
    pick: (own: { firstOrder: Motes.Estimate; total: Motes.Estimate }) => Motes.Estimate,
  ): unknown =>
    sobol.method === "sobol"
      ? Object.values(sobol.parameters).map((own) => {
          const estimate = pick(own);

          return { interval: estimate.interval.map(bits), value: bits(estimate.value) };
        })
      : [];

  return {
    bayesian: logEntry(bayesian.outcome),
    cmaes: logEntry(cmaes.outcome),
    morris:
      morris.method === "morris"
        ? Object.values(morris.parameters).map((own) => ({
            effects: own.effects.map(bits),
            mu: bits(own.mu),
            muStar: bits(own.muStar),
            sigma: bits(own.sigma),
          }))
        : [],
    sobol: {
      firstOrder: estimates((own) => own.firstOrder),
      total: estimates((own) => own.total),
      variance: sobol.method === "sobol" ? bits(sobol.variance) : "",
    },
  };
}

/**
 * Runs a model for its baseline ticks from its defaults and a seed, through a model world, and reads out its metrics, every agent layer and the digest of its snapshot.
 * @param motes - The package.
 * @param model - The model.
 * @param seed - The seed.
 * @returns The bits of each metric, one agent entry per layer, in layer order, and the snapshot's digest.
 */
function baselineOf(motes: typeof Motes, model: Motes.ModelDefinition, seed: number): Baseline {
  using world = motes.createModelWorld(model.id, {}, seed);
  world.run(model.baselineTicks);
  const agents = world.agentLayers.map((layer, index) => {
    const data = world.agentData(index);

    return {
      colour: digestDoubles(Array.from(data.colour)),
      count: data.slots.length,
      heading: digestDoubles(Array.from(data.heading)),
      kind: layer.kind,
      positions: digestDoubles(Array.from(data.positions)),
      size: digestDoubles(Array.from(data.size)),
      slots: digestDoubles(Array.from(data.slots)),
    };
  });
  const metrics = Object.fromEntries(
    Object.entries(world.metrics()).map(([name, value]) => [name, bits(value)]),
  );

  // The snapshot comes last, as the engine's baselines take it: reading a generated field for a metric realises its chunks, which the snapshot records.
  return { agents, digest: fnv1a64(world.serialise()), metrics };
}

/**
 * Recomputes the baselines and search goldens through the package.
 * @param motes - The package, the Node or the browser build.
 * @param seeds - The seeds each model's baseline is computed at, the set the committed manifest holds.
 * @returns What the committed files must hold.
 */
export function goldenModels(motes: typeof Motes, seeds: readonly number[]): GoldenModels {
  const baselines = Object.fromEntries(
    motes
      .listModels()
      .map((model) => [
        model.id,
        Object.fromEntries(seeds.map((seed) => [String(seed), baselineOf(motes, model, seed)])),
      ]),
  );
  const rng = motes.createRng(SHUFFLE_SEED);
  let logsMatchText = true;
  const matches = (outcome: Motes.SearchOutcome, text: string): void => {
    const parsed: unknown = JSON.parse(text);
    logsMatchText &&= JSON.stringify(parsed) === JSON.stringify(outcome.log);
  };
  const searches = Object.fromEntries(
    searchers().map(([name, searcher, objectiveCount]) => {
      const objectives: Motes.ObjectiveSpec[] = [{ direction: "minimise", name: "near" }];
      if (objectiveCount === TWO_OBJECTIVES) {
        objectives.push({ direction: "minimise", name: "far" });
      }
      const { outcome, text } = drive(
        motes,
        {
          batchSize: SEARCH_BATCH,
          budget: SEARCH_BUDGET,
          objectives,
          replicates: SEARCH_REPLICATES,
          searcher,
          seed: SEARCH_SEED,
          space: box(SEARCH_DIMENSIONS, SEARCH_BOUND),
        },
        nearFar,
        rng,
      );
      matches(outcome, text);

      return [
        name,
        {
          best: bits(best(outcome)),
          candidates: outcome.evaluations?.length,
          logDigest: fnv1a64(new TextEncoder().encode(text)),
          metricsDigest: digestDoubles(
            outcome.log.flatMap((record) => Object.values(record.metrics)),
          ),
          runs: outcome.log.length,
        },
      ];
    }),
  );

  return { baselines, logsMatchText, numeric: numericEntries(motes, rng, matches), searches };
}
