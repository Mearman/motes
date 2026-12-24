import type { ModelDefinition, ParameterSpace, Values } from "@mearman/motes-wasm";
import type { MotesDocument } from "@mearman/motes/document";
import { findModel, withModelWorld } from "../catalogue.ts";
import type { CodeLanguage } from "../document-editor/controller.ts";
import { codeLanguageOf, MODEL_CODE_IMPORTS } from "../runtime/code-language.ts";
import { readDialect } from "../runtime/dialect.ts";
import { documentModel, printedModel, shownModel } from "../runtime/printed.ts";
import { DEFAULT_SEED } from "../viewer-state.ts";
import type { ExperimentModel, SearchedModel } from "./experiment.ts";
import { createProgramReader } from "./program-client.ts";
import type { Program, ProgramReader } from "./program-client.ts";
import type { Opening } from "./program-runs.ts";

/** The model of an experiment as its page shows and runs it. */
export interface Target extends SearchedModel {
  /** Its name in an address and a file's name. */
  readonly id: string;
  readonly title: string;
  /** The program the page's workers run it as, or undefined for a registered model, which the engine runs by its id. */
  readonly program: Program | undefined;
  /** The metrics it reports with the values held, in order. */
  readonly metrics: (values: Values) => readonly string[];
  /** What the world of the values and the seed says of itself as it is built. */
  readonly open: (values: Values, seed: number) => Promise<Opening>;
  /** Ends whatever it holds to read worlds with, when its page is left. */
  readonly close: () => void;
}

/** The parts of a target the program's page model gives. */
interface Named {
  readonly id: string;
  readonly title: string;
  readonly parameters: ParameterSpace;
  readonly defaults: Values;
  readonly baselineTicks: number | undefined;
}

/**
 * A registered model by the id an experiment names.
 * @param id - The id.
 * @returns The model.
 * @throws RangeError when the library has none of that id.
 */
function registered(id: string): ModelDefinition {
  const model = findModel(id);
  if (model === undefined) {
    throw new RangeError(`The library has no model called ${id}.`);
  }

  return model;
}

/**
 * The registered model of an id as an experiment's target.
 * @param id - The id.
 * @returns The target, whose worlds the page builds itself.
 * @throws RangeError when the library has no model of that id.
 */
export function libraryTarget(id: string): Target {
  const model = registered(id);

  return {
    baselineTicks: model.baselineTicks,
    close: () => undefined,
    defaults: model.defaults,
    id,
    metrics: (values) =>
      withModelWorld(model, { seed: DEFAULT_SEED, values }, (world) =>
        Object.keys(world.metrics()),
      ),
    open: async (values, seed) =>
      Promise.resolve(
        withModelWorld(model, { seed, values }, (world) => ({
          axisSizes: Array.from(world.space().axisSizes),
          metrics: Object.keys(world.metrics()),
          values: world.values,
        })),
      ),
    parameters: model.parameters,
    program: undefined,
    reference: id,
    title: model.title,
  };
}

/**
 * A program as an experiment's target. Its metrics are declared once for every world it builds, so they are read from the one at its defaults.
 * @param reference - The model as the experiment's link holds it.
 * @param program - The program.
 * @param named - What the page shows of it, given its worker to ask.
 * @returns The target.
 */
async function programTarget(
  reference: ExperimentModel,
  program: Program,
  named: (reader: ProgramReader) => Promise<Named>,
): Promise<Target> {
  const reader = createProgramReader(program);
  try {
    const parts = await named(reader);
    const { metrics } = await reader.open({}, DEFAULT_SEED);

    return {
      ...parts,
      close: reader.close,
      metrics: () => metrics,
      open: reader.open,
      program,
      reference,
    };
  } catch (error) {
    reader.close();
    throw error;
  }
}

/** What the code an experiment is on is run as. */
export type CodeReading =
  /** Code of the block dialect: the document it reads as, whose printed program runs in its place, as on the model's own page. */
  | { readonly kind: "document"; readonly document: MotesDocument }
  /** Any other code, which runs as it was written. */
  | { readonly kind: "code"; readonly language: CodeLanguage };

/**
 * Reads the code an experiment is on, running none of it.
 * @param source - The code.
 * @returns What it is run as.
 * @throws RangeError for code of neither engine.
 */
export function readCode(source: string): CodeReading {
  const language = codeLanguageOf(source);
  if (language === undefined) {
    throw new RangeError(`This is not a model’s code. ${MODEL_CODE_IMPORTS}`);
  }
  const { document } = readDialect(language, source);

  return document === undefined ? { kind: "code", language } : { document, kind: "document" };
}

/**
 * A document as an experiment's target.
 * @param reference - The model as the experiment's link holds it: the document, or the code it reads from.
 * @param document - The document.
 * @param id - The library model it is an edit of, whose name it keeps, or undefined for a model of the user's own.
 * @returns The target, which runs the program the document prints.
 */
async function documentTarget(
  reference: ExperimentModel,
  document: MotesDocument,
  id: string | undefined,
): Promise<Target> {
  const printed = printedModel(document);
  const model = id === undefined ? documentModel(document) : shownModel(registered(id), printed);

  return programTarget(
    reference,
    { language: printed.language, source: printed.source },
    async () =>
      Promise.resolve({
        baselineTicks: undefined,
        defaults: model.defaults,
        id: model.id,
        parameters: model.parameters,
        title: model.title,
      }),
  );
}

/**
 * The target of an experiment's model, building a world of a model of the user's own in a worker to read its metrics.
 * @param reference - The model as the experiment's link holds it. Code outside the block dialect runs here, so the caller asks the user before it opens such code they have not run.
 * @returns The target.
 * @throws RangeError when the library has no model of the id, or the program does not build.
 */
export async function openTarget(reference: ExperimentModel): Promise<Target> {
  if (typeof reference === "string") {
    return libraryTarget(reference);
  }
  if (reference.kind === "document") {
    return documentTarget(reference, reference.document, reference.id);
  }
  const { source } = reference;
  const reading = readCode(source);
  if (reading.kind === "document") {
    return documentTarget(reference, reading.document, undefined);
  }

  return programTarget(reference, { language: reading.language, source }, async (reader) => {
    const { baselineTicks, defaults, id, parameters, title } = await reader.describe();

    return { baselineTicks, defaults, id, parameters, title };
  });
}
