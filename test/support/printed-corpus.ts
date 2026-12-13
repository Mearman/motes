import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { ModelWorld } from "@mearman/motes-wasm";
import { checkDocument, printPython, printTypeScript } from "../../src/document/index.ts";
import { fnv1a64 } from "../../src/web/index.ts";
import { isRecord } from "./records.ts";
import { withoutTypes } from "./strip-types.ts";
import type { MotesDocument } from "../../src/document/index.ts";

const FIXTURES = join(import.meta.dirname, "..", "fixtures", "document");
const MANIFEST = join(FIXTURES, "corpus.json");
const MODEL_ENTRY = "@mearman/motes-wasm/model";

/** A number as JSON holds it: an infinity, NaN or negative zero by name. */
export type Described = "-0" | "-inf" | "inf" | "nan" | number;

/** One program of the corpus, as the manifest lists it: the language runs read the same list. */
export interface CorpusCase {
  /** The path of the document under `test/fixtures/document`. */
  readonly document: string;
  /** Pairs of metrics of the case that must give the same number, whatever it is. */
  readonly equalMetrics?: readonly (readonly [string, string])[];
  /** The id of another case this one must equal: the same metrics and the same snapshot digest, the way a program using routines equals the same program with them written out. */
  readonly equals?: string;
  /** What the named metrics must give, for a case whose results are known without running anything. */
  readonly expect?: Readonly<Record<string, Described>>;
  /** The case's name, which names its files. */
  readonly id: string;
  /** The id of the registered model the case must reproduce, when it is a gallery form. */
  readonly registered?: string;
  /** The seed of the world. */
  readonly seed: number;
  /** How many ticks to run. */
  readonly ticks: number;
}

/** What running a program gives: each metric as a JSON-safe value and the digest of the snapshot. */
export interface Outcome {
  readonly digest: string;
  readonly metrics: Readonly<Record<string, Described>>;
}

function isPair(value: unknown): value is readonly [string, string] {
  return (
    Array.isArray(value) &&
    value.length === 2 &&
    value.every((entry): entry is string => typeof entry === "string")
  );
}

function isCase(value: unknown): value is CorpusCase {
  return (
    isRecord(value) &&
    typeof value.document === "string" &&
    typeof value.id === "string" &&
    typeof value.seed === "number" &&
    typeof value.ticks === "number" &&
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

/**
 * The document of a case, validated.
 * @param entry - The case.
 * @returns The document.
 * @throws Error when it is not valid.
 */
export function corpusDocument(entry: Readonly<CorpusCase>): MotesDocument {
  const raw: unknown = JSON.parse(readFileSync(join(FIXTURES, entry.document), "utf8"));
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

function isModelWorld(value: unknown): value is ModelWorld {
  return (
    typeof value === "object" &&
    value !== null &&
    ["metrics", "run", "serialise"].every(
      (member) => typeof Reflect.get(value, member) === "function",
    ) &&
    Symbol.dispose in value
  );
}

/**
 * Prints a case's document as TypeScript, writes it to a file and runs its `build` on the WebAssembly engine.
 * @param entry - The case.
 * @param directory - A directory to write the program in.
 * @returns The metrics and the snapshot digest after the case's ticks.
 */
export async function runTypeScript(
  entry: Readonly<CorpusCase>,
  directory: string,
): Promise<Outcome> {
  const entryPoint = createRequire(import.meta.url).resolve(MODEL_ENTRY);
  const printed = printTypeScript(corpusDocument(entry), {
    moduleSpecifier: pathToFileURL(entryPoint).href,
  });
  // The printed program annotates a routine's parameters, which the runtime does not read.
  const program = withoutTypes(printed.text);
  mkdirSync(directory, { recursive: true });
  const file = join(directory, `${entry.id}.mjs`);
  writeFileSync(file, program);
  const loaded: unknown = await import(pathToFileURL(file).href);
  const build: unknown = isRecord(loaded) ? loaded.build : undefined;
  if (typeof build !== "function") {
    throw new TypeError(`${entry.id} does not export build`);
  }
  const world: unknown = Reflect.apply(build, undefined, [entry.seed]);
  if (!isModelWorld(world)) {
    throw new TypeError(`${entry.id}'s build did not give a world`);
  }
  using held = world;
  {
    held.run(entry.ticks);

    return {
      digest: fnv1a64(held.serialise()),
      metrics: Object.fromEntries(
        Object.entries(held.metrics()).map(([name, value]) => [name, describeNumber(value)]),
      ),
    };
  }
}

/**
 * Prints a case's document as Python and writes it to a file.
 * @param entry - The case.
 * @param directory - The directory the Python program goes in.
 */
export function writePython(entry: Readonly<CorpusCase>, directory: string): void {
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, `${entry.id}.py`), printPython(corpusDocument(entry)).text);
}
