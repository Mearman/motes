import { observedMetrics } from "@mearman/motes-wasm";
import type {
  EvaluationRecord,
  Metrics,
  ModelDefinition,
  Observation,
  RunRequest,
  Values,
} from "@mearman/motes-wasm";
import { definitionOf } from "../runtime/definition.ts";
import type { BuildWorld, LoadedProgram } from "../runtime/printed-model.ts";

/** What a world says of itself as it is built, which the experiment page reads of a model and of each run it links to. */
export interface Opening {
  /** The cells along each lattice axis of its space; empty for a space without axes. */
  readonly axisSizes: readonly number[];
  /** The metrics it reports, in order. */
  readonly metrics: readonly string[];
  /** The value of every parameter. */
  readonly values: Values;
}

/** The runs of one experiment: the values its candidates share and how long each run lasts. */
export interface RunSettings {
  /** The parameters held at a value; one named neither here nor by the candidate takes its default. */
  readonly values: Values;
  readonly ticks: number;
  /** When each run is also sampled on its way, or undefined when it is not. */
  readonly observe: Observation | undefined;
}

/** What the page asks a worker that runs programs, with a number to match the answer by. */
export type ProgramRequest = { readonly id: number; readonly source: string } & (
  | { readonly kind: "run"; readonly run: RunRequest; readonly settings: RunSettings }
  | { readonly kind: "open"; readonly seed: number; readonly values: Values }
  | { readonly kind: "describe" }
);

/** The worker's answer to a request: the record of a run, the opening of a world, the program's definition, or why it failed. */
export type ProgramAnswer = { readonly id: number } & (
  | { readonly kind: "record"; readonly record: EvaluationRecord }
  | { readonly kind: "opening"; readonly opening: Opening }
  | { readonly kind: "definition"; readonly definition: ModelDefinition }
  | { readonly kind: "error"; readonly message: string }
);

/**
 * Performs one run of a search on a program, as the engine's `evaluateRun` performs one on a registered model: a world at the run's seed with the candidate's values over the held ones, run for the experiment's ticks, and its metrics read, on the way as well when the experiment observes its runs.
 * @param build - The program's `build`.
 * @param settings - What the experiment's runs share.
 * @param run - The run.
 * @returns Its record.
 */
export function evaluateProgram(
  build: BuildWorld,
  settings: RunSettings,
  run: RunRequest,
): EvaluationRecord {
  using world = build(run.seed, { ...settings.values, ...run.candidate.values });
  const { observe, ticks } = settings;
  if (observe === undefined) {
    world.run(ticks);

    return { ...run, metrics: world.metrics() };
  }
  world.run(observe.from);
  const samples: Metrics[] = [world.metrics()];
  let tick = observe.from;
  for (; tick + observe.every <= ticks; tick += observe.every) {
    world.run(observe.every);
    samples.push(world.metrics());
  }
  world.run(ticks - tick);

  return { ...run, metrics: observedMetrics(samples, world.metrics()) };
}

/**
 * Builds a program's world and reads what it says of itself at tick 0.
 * @param build - The program's `build`.
 * @param values - The values chosen; the others take their defaults.
 * @param seed - The seed.
 * @returns The opening.
 */
export function openingOf(build: BuildWorld, values: Values, seed: number): Opening {
  using world = build(seed, values);

  return {
    axisSizes: Array.from(world.space().axisSizes),
    metrics: Object.keys(world.metrics()),
    values: world.values,
  };
}

/**
 * Answers a request with the program it names.
 * @param load - Loads a program.
 * @param request - The request.
 * @returns The answer, which holds the error of a program that does not load, build or run.
 */
export async function answerProgram(
  load: (source: string) => LoadedProgram | Promise<LoadedProgram>,
  request: ProgramRequest,
): Promise<ProgramAnswer> {
  const { id } = request;
  try {
    const program = await load(request.source);
    switch (request.kind) {
      case "run":
        return {
          id,
          kind: "record",
          record: evaluateProgram(program.build, request.settings, request.run),
        };
      case "open":
        return {
          id,
          kind: "opening",
          opening: openingOf(program.build, request.values, request.seed),
        };
      case "describe":
        return { definition: definitionOf(program), id, kind: "definition" };
      default:
        throw new Error(`Unknown request ${JSON.stringify(request satisfies never)}`);
    }
  } catch (error) {
    return { id, kind: "error", message: error instanceof Error ? error.message : String(error) };
  }
}
