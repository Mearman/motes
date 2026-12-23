import { printTypeScript } from "@mearman/motes/document";
import type { MotesDocument } from "@mearman/motes/document";
import type {
  ModelDefinition,
  ParameterSpace,
  ParameterSpec,
  ParameterValue,
  Values,
} from "@mearman/motes-wasm";
import type { CodeLanguage } from "../document-editor/controller.ts";

/** What the viewer shows of a model: the parts of a library model's definition it reads, which a document of the user's own has as well. */
export type ViewedModel = Pick<
  ModelDefinition,
  "defaults" | "id" | "parameters" | "summary" | "title"
>;

/** A program as the stage runs it in place of the registered model: a block model's printed TypeScript or a model written as code, its language and the parameters it declares, which the stage's values and the parameter panel follow. */
export interface PrintedModel {
  readonly language: CodeLanguage;
  readonly source: string;
  /** The document's parameters, in the order it declares them. */
  readonly parameters: ParameterSpace;
  /** The value of each parameter when none is chosen. */
  readonly defaults: Values;
}

/**
 * A document's parameter as the panel and the engine describe it.
 * @param parameter - The document's parameter.
 * @returns Its spec.
 */
function specOf(parameter: MotesDocument["params"][number]): ParameterSpec {
  if (parameter.t === "choice") {
    return { choices: parameter.choices, kind: "choice" };
  }
  const unit = parameter.unit === undefined ? {} : { unit: parameter.unit };
  if (parameter.t === "int") {
    return { kind: "integer", max: parameter.max, min: parameter.min, ...unit };
  }

  return {
    kind: "real",
    max: parameter.max,
    min: parameter.min,
    ...(parameter.scale === undefined ? {} : { scale: parameter.scale }),
    ...unit,
  };
}

/**
 * A document's parameters with their defaults, in the order it declares them.
 * @param document - The document.
 * @returns The parameters and the value of each when none is chosen.
 */
function declaredBy(document: MotesDocument): Pick<PrintedModel, "defaults" | "parameters"> {
  return {
    defaults: Object.fromEntries(document.params.map((parameter) => [parameter.id, parameter.def])),
    parameters: Object.fromEntries(
      document.params.map((parameter) => [parameter.id, specOf(parameter)]),
    ),
  };
}

/**
 * The program the stage runs for a document.
 * @param document - The document.
 * @returns Its printed TypeScript and its parameters.
 */
export function printedModel(document: MotesDocument): PrintedModel {
  return {
    ...declaredBy(document),
    language: "typescript",
    source: printTypeScript(document).text,
  };
}

/** A document's title as a page shows it. */
interface Headline {
  readonly title: string;
  readonly summary: string;
}

/** The first sentence of a text and the rest of it: a full stop, question or exclamation mark ends a sentence where a space and more text follow it. */
const FIRST_SENTENCE = /^(?<first>.+?[.!?])\s+(?<rest>\S.*)$/u;

/**
 * Splits a document's title, the one comment above the model, into the heading of its page and the summary under it: its first sentence and the rest.
 * @param document - The document.
 * @returns The heading, which is the model's name when the document has no title, and the summary, empty when the title is one sentence.
 */
export function headlineOf(document: Readonly<Pick<MotesDocument, "name" | "title">>): Headline {
  const { name, title } = document;
  if (title === undefined) {
    return { summary: "", title: name };
  }
  const parts = FIRST_SENTENCE.exec(title)?.groups;
  const heading = parts?.first ?? title;

  return { summary: parts?.rest ?? "", title: heading.replace(/\.$/u, "") };
}

/**
 * The model a document of the user's own is, whether or not the library has one of its name.
 * @param document - The document.
 * @returns The model, titled by the first sentence of the document's title and summarised by the rest of it, or titled by its name when it has none.
 */
export function documentModel(document: MotesDocument): ViewedModel {
  return {
    ...declaredBy(document),
    ...headlineOf(document),
    id: document.name,
  };
}

/**
 * The program the stage runs for a model written as code.
 * @param language - The code's language.
 * @param source - The code.
 * @param definition - The definition its code gives (`definitionOf`).
 * @returns The code and its parameters.
 */
export function codeModel(
  language: CodeLanguage,
  source: string,
  definition: ModelDefinition,
): PrintedModel {
  return {
    defaults: definition.defaults,
    language,
    parameters: definition.parameters,
    source,
  };
}

/**
 * The model as the parameter panel shows it: the registered model, or with a printed program its parameters and defaults in place of the registered model's.
 * @param model - The registered model.
 * @param printed - The printed program, or undefined while the registered model runs.
 * @returns The model to show.
 */
export function shownModel(model: ViewedModel, printed: PrintedModel | undefined): ViewedModel {
  return printed === undefined
    ? model
    : { ...model, defaults: printed.defaults, parameters: printed.parameters };
}

function holds(spec: ParameterSpec, value: ParameterValue): boolean {
  if (spec.kind === "choice") {
    return spec.choices.includes(value);
  }

  return (
    typeof value === "number" &&
    value >= spec.min &&
    value <= spec.max &&
    (spec.kind === "real" || Number.isInteger(value))
  );
}

/**
 * The values of exactly the parameters a model declares: a value the model still accepts is kept, and one it no longer has or no longer accepts (a removed parameter, a changed range or choices) is dropped for the default.
 * @param model - The model whose parameters are valued.
 * @param values - The values chosen so far.
 * @returns A value for each parameter.
 */
export function valuesFor(
  model: Pick<ViewedModel, "defaults" | "parameters">,
  values: Values,
): Values {
  return Object.fromEntries(
    Object.entries(model.parameters).map(([name, spec]) => {
      const chosen = values[name];
      const fallback = model.defaults[name];
      if (fallback === undefined) {
        throw new RangeError(`the parameter ${name} has no default`);
      }

      return [name, chosen !== undefined && holds(spec, chosen) ? chosen : fallback];
    }),
  );
}
