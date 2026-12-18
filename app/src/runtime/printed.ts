import { printTypeScript } from "@mearman/motes/document";
import type { MotesDocument } from "@mearman/motes/document";
import type {
  ModelDefinition,
  ParameterSpace,
  ParameterSpec,
  ParameterValue,
  Values,
} from "@mearman/motes-wasm";

/** A program as the stage runs it in place of the registered model: a block model's printed TypeScript or a model written as TypeScript, and the parameters it declares, which the stage's values and the parameter panel follow. */
export interface PrintedModel {
  /** Where the program comes from: printed from a block model's document, which the link names by the registered model, or a model written as code, which the link carries. */
  readonly origin: "code" | "document";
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
 * The program the stage runs for a document.
 * @param document - The document.
 * @returns Its printed TypeScript and its parameters.
 */
export function printedModel(document: MotesDocument): PrintedModel {
  return {
    defaults: Object.fromEntries(document.params.map((parameter) => [parameter.id, parameter.def])),
    origin: "document",
    parameters: Object.fromEntries(
      document.params.map((parameter) => [parameter.id, specOf(parameter)]),
    ),
    source: printTypeScript(document).text,
  };
}

/**
 * The program the stage runs for a model written as TypeScript.
 * @param source - The code.
 * @param definition - The definition its code gives (`describeProgram`).
 * @returns The code and its parameters.
 */
export function codeModel(source: string, definition: ModelDefinition): PrintedModel {
  return {
    defaults: definition.defaults,
    origin: "code",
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
export function shownModel(
  model: ModelDefinition,
  printed: PrintedModel | undefined,
): ModelDefinition {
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
export function valuesFor(model: ModelDefinition, values: Values): Values {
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
