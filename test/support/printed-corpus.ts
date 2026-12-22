import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { ModelDefinition, ModelWorld } from "@mearman/motes-wasm";
import { checkDocument, printPython, printTypeScript } from "../../src/document/index.ts";
import { fnv1a64 } from "../../src/web/index.ts";
import { isRecord } from "./records.ts";
import { bitsOf, digestDoubles, readSeededBaselines } from "./baselines.ts";
import type { Baseline } from "./baselines.ts";
import { TEMPLATES } from "./documents.ts";
import { withoutTypes } from "./strip-types.ts";
import type { MotesDocument } from "../../src/document/index.ts";

const FIXTURES = join(import.meta.dirname, "..", "fixtures", "document");
const MANIFEST = join(FIXTURES, "corpus.json");
const MODEL_ENTRY = "@mearman/motes-wasm/model";

/** A number as JSON holds it: an infinity, NaN or negative zero by name. */
export type Described = "-0" | "-inf" | "inf" | "nan" | number;

/** One program of the corpus, as the manifest lists it: the language runs read the same list. */
export interface CorpusCase {
  /** The path of the document under `test/fixtures/document`; a case has this or a `template`. */
  readonly document?: string;
  /** Pairs of metrics of the case that must give the same number, whatever it is. */
  readonly equalMetrics?: readonly (readonly [string, string])[];
  /** The id of another case this one must equal: the same metrics and the same snapshot digest, the way a program using routines equals the same program with them written out. */
  readonly equals?: string;
  /** What the named metrics must give, for a case whose results are known without running anything. */
  readonly expect?: Readonly<Record<string, Described>>;
  /** The case's name, which names its files. */
  readonly id: string;
  /** The id of the registered model the case must reproduce, when it is a gallery form: the live model, its stored baselines in `crates/motes/tests/golden/v3_manifest.json` (the seed below is the lowest they are stored at, the ticks are every one's, and the document is also run at the others) and its definition. */
  readonly registered?: string;
  /** The seed of the world. */
  readonly seed: number;
  /** Values chosen over the model's defaults, for a case that runs the model somewhere its defaults do not reach, such as a choice parameter's other choice. A registered model's stored baseline is of its defaults, so a case with values is compared with the live registered model only. */
  readonly values?: Readonly<Record<string, number | string>>;
  /** The id of the template document of `src/models/documents` the case runs; a case has this or a `document`. */
  readonly template?: string;
  /** How many ticks to run. */
  readonly ticks: number;
}

/** What a baseline holds of one agent layer after its ticks: the kind, the number of motes and a digest of each array. */
export interface AgentReadout {
  readonly colour: string;
  readonly count: number;
  readonly heading: string;
  readonly kind: string;
  readonly positions: string;
  readonly size: string;
  readonly slots: string;
}

/** What running a program gives: each metric as a JSON-safe value, the digest of the snapshot and the readout of every agent layer. */
export interface Outcome {
  readonly agents: readonly AgentReadout[];
  readonly digest: string;
  readonly metrics: Readonly<Record<string, Described>>;
}

/** What a document declares of its model, as a registered model carries it: the members of a definition that a document holds. The title, summary, category and baseline ticks of a registered model are not part of a document. */
export type Declared = Pick<
  ModelDefinition,
  "agentLayers" | "defaults" | "id" | "layers" | "parameters"
>;

/** A program loaded: the world builder it exports, which takes a seed and the values chosen over the defaults, and the definition of its model. */
export interface Program {
  readonly build: (seed: number, values?: Readonly<Record<string, number | string>>) => unknown;
  readonly definition: () => Declared;
}

function isPair(value: unknown): value is readonly [string, string] {
  return (
    Array.isArray(value) &&
    value.length === 2 &&
    value.every((entry): entry is string => typeof entry === "string")
  );
}

function isValues(value: unknown): value is Readonly<Record<string, number | string>> {
  return (
    isRecord(value) &&
    Object.values(value).every((entry) => typeof entry === "number" || typeof entry === "string")
  );
}

function isCase(value: unknown): value is CorpusCase {
  return (
    isRecord(value) &&
    (typeof value.document === "string") !== (typeof value.template === "string") &&
    typeof value.id === "string" &&
    typeof value.seed === "number" &&
    typeof value.ticks === "number" &&
    (value.values === undefined || isValues(value.values)) &&
    (value.equalMetrics === undefined ||
      (Array.isArray(value.equalMetrics) && value.equalMetrics.every(isPair))) &&
    (value.equals === undefined || typeof value.equals === "string")
  );
}

/**
 * The cases of the corpus, read from the manifest both language runs read.
 * @returns The cases in the manifest's order.
 */
export function corpusCases(): readonly CorpusCase[] {
  const parsed: unknown = JSON.parse(readFileSync(MANIFEST, "utf8"));
  if (!isRecord(parsed) || !Array.isArray(parsed.cases) || !parsed.cases.every(isCase)) {
    throw new TypeError("corpus.json is malformed");
  }

  return parsed.cases;
}

/** One comparison of a registered model's template document with its stored baseline: the case that runs the document at the model's defaults, and one of the seeds the baselines are stored at. */
export interface DocumentComparison {
  /** The stored baseline of the model at the seed. */
  readonly baseline: Baseline;
  /** The corpus case that runs the model's template document at its defaults. */
  readonly entry: CorpusCase;
  /** The seed the baseline was stored at, which the document is run at. */
  readonly seed: number;
}

/**
 * The comparisons of the template documents with the stored baselines: each case that runs a registered model's template at its defaults, for every seed the baselines are stored at. The checks are made from this list, so a model or a seed in it is never left out of them.
 * @returns The comparisons, by the case's place in the manifest and then the seed.
 * @throws TypeError when a case's model has no baseline at some seed.
 */
export function documentComparisons(): readonly DocumentComparison[] {
  const stored = readSeededBaselines();
  const comparisons: DocumentComparison[] = [];
  for (const entry of corpusCases()) {
    if (entry.registered === undefined || entry.values !== undefined) {
      continue;
    }
    const bySeed = stored[entry.registered];
    if (bySeed === undefined) {
      throw new TypeError(`the manifest holds no baselines of ${entry.registered}`);
    }
    for (const [seed, baseline] of Object.entries(bySeed)) {
      comparisons.push({ baseline, entry, seed: Number(seed) });
    }
  }

  return comparisons;
}

function documentPath(entry: Readonly<CorpusCase>): string {
  if (entry.template !== undefined) {
    return join(TEMPLATES, `${entry.template}.json`);
  }
  if (entry.document !== undefined) {
    return join(FIXTURES, entry.document);
  }
  throw new TypeError(`the case ${entry.id} names neither a document nor a template`);
}

/**
 * The document of a case, validated.
 * @param entry - The case.
 * @returns The document.
 * @throws Error when it is not valid.
 */
export function corpusDocument(entry: Readonly<CorpusCase>): MotesDocument {
  const raw: unknown = JSON.parse(readFileSync(documentPath(entry), "utf8"));
  const checked = checkDocument(raw);
  if (!checked.ok) {
    throw new Error(`${entry.id} is not valid: ${JSON.stringify(checked.diagnostics)}`);
  }

  return checked.document;
}

/**
 * A number as JSON holds it: infinities, NaN and negative zero by name.
 * @param value - The number.
 * @returns The number, or its name.
 */
export function describeNumber(value: number): Described {
  if (Number.isNaN(value)) {
    return "nan";
  }
  if (value === Infinity) {
    return "inf";
  }
  if (value === -Infinity) {
    return "-inf";
  }

  return Object.is(value, -0) ? "-0" : value;
}

/** Whether a value has the members of a definition; the test that compares them to the registered model's is what checks their contents. */
function isDeclared(value: unknown): value is Declared {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    isRecord(value.parameters) &&
    isRecord(value.defaults) &&
    Array.isArray(value.layers) &&
    Array.isArray(value.agentLayers)
  );
}

/**
 * The bit pattern of a number as the corpus's JSON holds it, in the 16 hex digits the baselines write.
 * @param value - The number or its name.
 * @returns Its bits, or `NaN` for a NaN, as the baselines write one.
 */
export function describedBits(value: Described): string {
  if (value === "nan") {
    return "NaN";
  }
  if (value === "inf") {
    return bitsOf(Infinity);
  }
  if (value === "-inf") {
    return bitsOf(-Infinity);
  }

  return bitsOf(value === "-0" ? -0 : value);
}

/**
 * Whether a value is a model world, which a printed program's `build` returns.
 * @param value - Any value.
 * @returns True when it has the members a model world has.
 */
export function isModelWorld(value: unknown): value is ModelWorld {
  return (
    typeof value === "object" &&
    value !== null &&
    ["agentData", "metrics", "run", "serialise"].every(
      (member) => typeof Reflect.get(value, member) === "function",
    ) &&
    Symbol.dispose in value
  );
}

/** The program's last line, which binds the model's variable: `export const build = <model>.build;` in TypeScript and `build = <model>.build` in Python. */
const BUILD_LINE = /^(?:export const )?build = (?<model>\w+)\.build;?$/mu;

/**
 * A printed program with its model's `definition` exported beside `build`, so a test can read what the document declares (the parameters, defaults, layers and agent layers) as a registered model carries it.
 * @param text - The program as a printer wrote it.
 * @param language - The program's language.
 * @returns The program with one more line.
 * @throws Error when the program does not end as the printers write it.
 */
function exportingDefinition(text: string, language: "python" | "typescript"): string {
  const model = BUILD_LINE.exec(text)?.groups?.model;
  if (model === undefined) {
    throw new Error("the printed program does not export build as the printers write it");
  }

  return language === "python"
    ? `${text}definition = ${model}.definition\n`
    : `${text}export const definition = ${model}.definition;\n`;
}

/**
 * The readout of every agent layer of a world, as a baseline holds it.
 * @param world - A model world.
 * @returns One entry per agent layer, in layer order.
 */
function readAgents(world: ModelWorld): readonly AgentReadout[] {
  return world.agentLayers.map((layer, index) => {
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
}

/**
 * Prints a document as TypeScript, writes it to a file and loads the module.
 * @param document - The document.
 * @param name - The name of the file, without its extension.
 * @param directory - A directory to write the program in.
 * @returns The program's `build` and `definition`.
 */
export async function loadPrinted(
  document: MotesDocument,
  name: string,
  directory: string,
): Promise<Program> {
  const entryPoint = createRequire(import.meta.url).resolve(MODEL_ENTRY);
  const printed = printTypeScript(document, {
    moduleSpecifier: pathToFileURL(entryPoint).href,
  });
  // The printed program annotates a routine's parameters, which the runtime does not read.
  const program = withoutTypes(exportingDefinition(printed.text, "typescript"));
  mkdirSync(directory, { recursive: true });
  const file = join(directory, `${name}.mjs`);
  writeFileSync(file, program);
  const loaded: unknown = await import(pathToFileURL(file).href);
  const build: unknown = isRecord(loaded) ? loaded.build : undefined;
  const definition: unknown = isRecord(loaded) ? loaded.definition : undefined;
  if (typeof build !== "function" || typeof definition !== "function") {
    throw new TypeError(`${name} does not export build and definition`);
  }

  return {
    build: (seed, values) => {
      const world: unknown = Reflect.apply(
        build,
        undefined,
        values === undefined ? [seed] : [seed, values],
      );

      return world;
    },
    definition: (): Declared => {
      const declared: unknown = Reflect.apply(definition, undefined, []);
      if (!isDeclared(declared)) {
        throw new TypeError(`${name}'s definition is not a model definition`);
      }

      return declared;
    },
  };
}

/**
 * Prints a case's document as TypeScript, writes it to a file and loads the module.
 * @param entry - The case.
 * @param directory - A directory to write the program in.
 * @returns The program's `build` and `definition`.
 */
export async function loadTypeScript(
  entry: Readonly<CorpusCase>,
  directory: string,
): Promise<Program> {
  return loadPrinted(corpusDocument(entry), entry.id, directory);
}

/** What a program is run with: the seed of its world, the ticks to run, and values chosen over the model's defaults. */
export interface RunRequest {
  readonly seed: number;
  readonly ticks: number;
  readonly values?: Readonly<Record<string, number | string>> | undefined;
}

/**
 * Prints a document as TypeScript, writes it to a file and runs its `build` on the WebAssembly engine.
 * @param document - The document.
 * @param name - The name of the file, without its extension.
 * @param directory - A directory to write the program in.
 * @param request - The seed, the ticks and the values to run it with.
 * @returns The metrics, the snapshot digest and the agent layers' readouts after the ticks.
 */
export async function runPrinted(
  document: MotesDocument,
  name: string,
  directory: string,
  request: RunRequest,
): Promise<Outcome> {
  const { build } = await loadPrinted(document, name, directory);
  const world = build(request.seed, request.values);
  if (!isModelWorld(world)) {
    throw new TypeError(`${name}'s build did not give a world`);
  }
  using held = world;
  {
    held.run(request.ticks);

    // The metrics come before the snapshot, as in the Python run: a metric that reads a generated field realises its chunks, and the snapshot records which chunks are realised.
    const metrics = Object.fromEntries(
      Object.entries(held.metrics()).map(([metric, value]) => [metric, describeNumber(value)]),
    );

    return { agents: readAgents(held), digest: fnv1a64(held.serialise()), metrics };
  }
}

/**
 * Prints a case's document as TypeScript, writes it to a file and runs its `build` on the WebAssembly engine.
 * @param entry - The case.
 * @param directory - A directory to write the program in.
 * @param seed - The seed of the world, which is the case's own unless a baseline at another seed is being compared.
 * @returns The metrics, the snapshot digest and the agent layers' readouts after the case's ticks.
 */
export async function runTypeScript(
  entry: Readonly<CorpusCase>,
  directory: string,
  seed: number = entry.seed,
): Promise<Outcome> {
  return runPrinted(corpusDocument(entry), entry.id, directory, {
    seed,
    ticks: entry.ticks,
    values: entry.values,
  });
}

/**
 * Prints a case's document as Python and writes it to a file, with the model's `definition` exported beside `build`.
 * @param entry - The case.
 * @param directory - The directory the Python program goes in.
 */
export function writePython(entry: Readonly<CorpusCase>, directory: string): void {
  mkdirSync(directory, { recursive: true });
  writeFileSync(
    join(directory, `${entry.id}.py`),
    exportingDefinition(printPython(corpusDocument(entry)).text, "python"),
  );
}
