import { checkDocument } from "@mearman/motes/document";
import {
  base64urlDecode,
  base64urlEncode,
  deflateCodec,
  utf8Decode,
  utf8Encode,
} from "@mearman/motes/web";
import type { ByteCodec } from "@mearman/motes/web";
import type {
  Aggregate,
  MethodSpec,
  ObjectiveSpec,
  Observation,
  ParameterValue,
  RangeSpec,
  ReproductionSpec,
  SearcherSpec,
} from "@mearman/motes-wasm";
import type { Experiment, ExperimentModel, SensitivitySpec, ShardSpec } from "./experiment.ts";

/**
 * The version of the experiment link format. A link of another version is refused rather than read as something it is not.
 */
export const EXPERIMENT_LINK_VERSION = 1;

/** Why an experiment link cannot be read. */
export class ExperimentLinkError extends RangeError {}

const SEPARATOR = ".";
const ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;

type Json = null | boolean | number | string | readonly Json[] | { readonly [key: string]: Json };

function fail(reason: string, cause?: unknown): never {
  throw new ExperimentLinkError(`The experiment link is not valid: ${reason}.`, { cause });
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function record(value: unknown, name: string): Readonly<Record<string, unknown>> {
  return isRecord(value) ? value : fail(`${name} must be an object`);
}

function number(value: unknown, name: string): number {
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : fail(`${name} must be a number`);
}

function count(value: unknown, name: string): number {
  const found = number(value, name);

  return Number.isSafeInteger(found) && found >= 0 ? found : fail(`${name} must be a whole number`);
}

function optionalCount(value: unknown, name: string): number | undefined {
  return value === undefined ? undefined : count(value, name);
}

function optionalNumber(value: unknown, name: string): number | undefined {
  return value === undefined ? undefined : number(value, name);
}

/**
 * A property that is present only when it has a value, as the optional settings of a searcher are.
 * @param key - The property's name.
 * @param value - Its value, or `undefined` to leave it out.
 * @returns An object with the property, or an empty one.
 */
function optional<K extends string, V>(key: K, value: V | undefined): Partial<Record<K, V>> {
  const present: Partial<Record<K, V>> = {};
  if (value !== undefined) {
    present[key] = value;
  }

  return present;
}

function parameterValue(value: unknown, name: string): ParameterValue {
  if (typeof value === "string") {
    return value;
  }

  return number(value, name);
}

function parseValues(value: unknown): Record<string, ParameterValue> {
  const values: Record<string, ParameterValue> = {};
  for (const [name, entry] of Object.entries(record(value, "the fixed values"))) {
    values[name] = parameterValue(entry, `the value of ${name}`);
  }

  return values;
}

function parseRange(value: unknown, name: string): RangeSpec {
  const range = record(value, `the range of ${name}`);
  if ("choices" in range) {
    const { choices } = range;
    if (!Array.isArray(choices) || choices.length === 0) {
      return fail(`the choices of ${name} must be a non-empty list`);
    }

    return {
      choices: choices.map((choice: unknown) => parameterValue(choice, `a choice of ${name}`)),
    };
  }

  return {
    max: number(range.max, `the maximum of ${name}`),
    min: number(range.min, `the minimum of ${name}`),
  };
}

function parseRanges(value: unknown): Record<string, RangeSpec> {
  const ranges: Record<string, RangeSpec> = {};
  for (const [name, entry] of Object.entries(record(value, "the ranges"))) {
    ranges[name] = parseRange(entry, name);
  }

  return ranges;
}

function parseObjective(value: unknown): ObjectiveSpec {
  const objective = record(value, "an objective");
  const { direction, name } = objective;
  if (typeof name !== "string") {
    return fail("an objective must name a metric");
  }
  if (direction !== "minimise" && direction !== "maximise") {
    return fail(`the objective ${name} must be minimised or maximised`);
  }
  const bound = optionalNumber(objective.bound, `the bound of ${name}`);

  return bound === undefined ? { direction, name } : { bound, direction, name };
}

function parseReproduction(value: unknown): ReproductionSpec | undefined {
  if (value === undefined) {
    return undefined;
  }
  const settings = record(value, "the reproduction settings");

  return {
    ...optional("crossoverIndex", optionalNumber(settings.crossoverIndex, "the crossover index")),
    ...optional(
      "crossoverProbability",
      optionalNumber(settings.crossoverProbability, "the crossover probability"),
    ),
    ...optional("mutationIndex", optionalNumber(settings.mutationIndex, "the mutation index")),
    ...optional(
      "mutationProbability",
      optionalNumber(settings.mutationProbability, "the mutation probability"),
    ),
  };
}

function parseLevels(value: unknown): number | Readonly<Record<string, number>> | undefined {
  if (value === undefined || typeof value === "number") {
    return optionalCount(value, "the grid levels");
  }
  const levels: Record<string, number> = {};
  for (const [name, entry] of Object.entries(record(value, "the grid levels"))) {
    levels[name] = count(entry, `the levels of ${name}`);
  }

  return levels;
}

function parseMean(value: unknown): readonly number[] | undefined {
  if (value === undefined) {
    return undefined;
  }

  return Array.isArray(value)
    ? value.map((entry: unknown) => number(entry, "the initial mean"))
    : fail("the initial mean must be a list");
}

/**
 * Reads a searcher and the settings its kind takes, dropping none silently: an unknown name is refused.
 * @param value - The parsed JSON.
 * @returns The searcher.
 */
export function parseSearcher(value: unknown): SearcherSpec {
  const searcher = record(value, "the searcher");
  switch (searcher.name) {
    case "grid":
      return { name: "grid", ...optional("levels", parseLevels(searcher.levels)) };
    case "random":
      return { name: "random" };
    case "latin-hypercube":
      return {
        name: "latin-hypercube",
        ...optional("samples", optionalCount(searcher.samples, "the samples")),
      };
    case "sobol": {
      const { scramble } = searcher;
      if (scramble !== undefined && typeof scramble !== "boolean") {
        return fail("scramble must be true or false");
      }

      return { name: "sobol", ...optional("scramble", scramble) };
    }
    case "annealing":
      return {
        name: "annealing",
        ...optional("coolingMoves", optionalCount(searcher.coolingMoves, "the cooling moves")),
        ...optional(
          "finalTemperature",
          optionalNumber(searcher.finalTemperature, "the final temperature"),
        ),
        ...optional(
          "initialTemperature",
          optionalNumber(searcher.initialTemperature, "the initial temperature"),
        ),
        ...optional("stepSize", optionalNumber(searcher.stepSize, "the step size")),
      };
    case "genetic":
      return {
        name: "genetic",
        ...optional("eliteCount", optionalCount(searcher.eliteCount, "the elite count")),
        ...optional(
          "populationSize",
          optionalCount(searcher.populationSize, "the population size"),
        ),
        ...optional("reproduction", parseReproduction(searcher.reproduction)),
        ...optional(
          "tournamentSize",
          optionalCount(searcher.tournamentSize, "the tournament size"),
        ),
      };
    case "nsga2":
      return {
        name: "nsga2",
        ...optional(
          "populationSize",
          optionalCount(searcher.populationSize, "the population size"),
        ),
        ...optional("reproduction", parseReproduction(searcher.reproduction)),
      };
    case "cmaes":
      return {
        name: "cmaes",
        ...optional("initialMean", parseMean(searcher.initialMean)),
        ...optional("initialSigma", optionalNumber(searcher.initialSigma, "the initial sigma")),
        ...optional(
          "populationSize",
          optionalCount(searcher.populationSize, "the population size"),
        ),
      };
    case "bayesian":
      return {
        name: "bayesian",
        ...optional(
          "candidateCount",
          optionalCount(searcher.candidateCount, "the candidate count"),
        ),
        ...optional(
          "initialSamples",
          optionalCount(searcher.initialSamples, "the initial samples"),
        ),
        ...optional("localCount", optionalCount(searcher.localCount, "the local count")),
      };
    default:
      return fail(`there is no searcher ${String(searcher.name)}`);
  }
}

function parseMethod(value: unknown): MethodSpec {
  const method = record(value, "the sensitivity method");
  if (method.name === "morris") {
    return {
      levels: count(method.levels, "the Morris levels"),
      name: "morris",
      trajectories: count(method.trajectories, "the Morris trajectories"),
    };
  }
  if (method.name === "sobol") {
    const resamples = optionalCount(method.resamples, "the resamples");
    const samples = count(method.samples, "the Sobol samples");

    return resamples === undefined
      ? { name: "sobol", samples }
      : { name: "sobol", resamples, samples };
  }

  return fail("the sensitivity method must be morris or sobol");
}

function parseSensitivity(value: unknown): SensitivitySpec {
  const sensitivity = record(value, "the sensitivity analysis");
  const { metric } = sensitivity;

  return typeof metric === "string"
    ? { method: parseMethod(sensitivity.method), metric }
    : fail("the sensitivity analysis must name a metric");
}

function parseAggregate(value: unknown): Aggregate | undefined {
  return value === undefined || value === "mean" || value === "worst"
    ? value
    : fail("the replicates must count by their mean or their worst");
}

function parseObservation(value: unknown): Observation | undefined {
  if (value === undefined) {
    return undefined;
  }
  const observe = record(value, "the observation");

  return {
    every: count(observe.every, "the ticks between samples"),
    from: count(observe.from, "the first tick sampled"),
  };
}

function parseShard(value: unknown): ShardSpec {
  const shard = record(value, "the shard");

  return {
    count: count(shard.count, "the shard count"),
    index: count(shard.index, "the shard index"),
  };
}

/**
 * Reads the model of an experiment: a registered model's id, or the document or the code of a model of the user's own.
 * @param value - The parsed JSON.
 * @returns The model.
 */
function parseModel(value: unknown): ExperimentModel {
  if (typeof value === "string" && ID_PATTERN.test(value)) {
    return value;
  }
  if (isRecord(value) && value.kind === "source" && typeof value.source === "string") {
    return { kind: "source", source: value.source };
  }
  if (isRecord(value) && value.kind === "document") {
    const { id } = value;
    if (id !== undefined && (typeof id !== "string" || !ID_PATTERN.test(id))) {
      return fail("the library model its document edits must be a model's identifier");
    }
    const checked = checkDocument(value.document);
    if (!checked.ok) {
      return fail(`its document is no model: ${checked.diagnostics[0]?.message ?? "it is empty"}`);
    }

    return { document: checked.document, kind: "document", ...optional("id", id) };
  }

  return fail("it must name a model");
}

/**
 * Reads an experiment from parsed JSON, checking the shape of every field; the engine checks the values against the model when the search is created.
 * @param value - The parsed JSON.
 * @returns The experiment.
 * @throws ExperimentLinkError naming the first field that is missing or of the wrong type.
 */
export function parseExperiment(value: unknown): Experiment {
  const experiment = record(value, "the experiment");
  const { objectives } = experiment;
  const model = parseModel(experiment.model);
  if (!Array.isArray(objectives)) {
    return fail("the objectives must be a list");
  }

  return {
    ...optional("aggregate", parseAggregate(experiment.aggregate)),
    ...optional("observe", parseObservation(experiment.observe)),
    batchSize: count(experiment.batchSize, "the batch size"),
    budget: count(experiment.budget, "the budget"),
    model,
    objectives: objectives.map(parseObjective),
    ranges: parseRanges(experiment.ranges),
    replicates: count(experiment.replicates, "the replicates"),
    searcher: parseSearcher(experiment.searcher),
    seed: count(experiment.seed, "the seed"),
    sensitivity: parseSensitivity(experiment.sensitivity),
    shard: parseShard(experiment.shard),
    ticks: count(experiment.ticks, "the ticks"),
    values: parseValues(experiment.values),
  };
}

/**
 * A value as JSON with every object's keys sorted and absent properties left out, so equal experiments always have the same text and so the same link.
 * @param value - Plain data: objects, arrays, strings, finite numbers, booleans and undefined properties.
 * @returns The JSON text.
 * @throws ExperimentLinkError for a number that is not finite or a value that is not plain data.
 */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(canonical(value));
}

function canonical(value: unknown): Json {
  if (value === null || typeof value === "boolean" || typeof value === "string") {
    return value;
  }
  if (typeof value === "number") {
    // -0 and 0 are the same setting, and JSON has one spelling for them.
    return Number.isFinite(value) ? (value === 0 ? 0 : value) : fail("a number is not finite");
  }
  if (Array.isArray(value)) {
    return value.map((entry: unknown) => canonical(entry));
  }
  if (isRecord(value)) {
    const sorted: Record<string, Json> = {};
    for (const key of Object.keys(value).toSorted()) {
      const entry = value[key];
      if (entry !== undefined) {
        sorted[key] = canonical(entry);
      }
    }

    return sorted;
  }

  return fail("it holds something other than plain data");
}

/**
 * The text of an experiment link: the format version, a dot, and the raw-deflated canonical JSON in unpadded base64url, the conventions of the run links in `src/web/url-state.ts`.
 * @param experiment - The experiment.
 * @param codec - The compressor; the browser's `CompressionStream` in the app.
 * @returns The text after `#/experiment/`.
 */
export async function encodeExperiment(
  experiment: Experiment,
  codec: Readonly<ByteCodec> = deflateCodec,
): Promise<string> {
  const bytes = await codec.compress(utf8Encode(canonicalJson(experiment)));

  return `${String(EXPERIMENT_LINK_VERSION)}${SEPARATOR}${base64urlEncode(bytes)}`;
}

/**
 * Reads the text of an experiment link.
 * @param text - What follows `#/experiment/`.
 * @param codec - The decompressor.
 * @returns The experiment.
 * @throws ExperimentLinkError when the version is not this app's or the text is not an experiment.
 */
export async function decodeExperiment(
  text: string,
  codec: Readonly<ByteCodec> = deflateCodec,
): Promise<Experiment> {
  const [versionText, payload, ...rest] = text.split(SEPARATOR);
  if (payload === undefined || rest.length > 0) {
    return fail("it must be a version and a payload");
  }
  if (versionText !== String(EXPERIMENT_LINK_VERSION)) {
    throw new ExperimentLinkError(
      `This experiment link is in format ${String(versionText)}, but this app reads format ${String(EXPERIMENT_LINK_VERSION)}.`,
    );
  }
  let json: unknown;
  try {
    json = JSON.parse(utf8Decode(await codec.decompress(base64urlDecode(payload))));
  } catch (error) {
    // The decoder's own words name its parts, which mean nothing to whoever follows the link.
    return fail("it is cut short or damaged", error);
  }

  return parseExperiment(json);
}
