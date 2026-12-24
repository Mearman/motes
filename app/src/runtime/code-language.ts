import type { CodeLanguage } from "../document-editor/controller.ts";

/** The one import of the TypeScript model API's functions that a program the stage loads starts a line with: `loadProgram` rewrites it to read the API this bundle carries. */
export const TYPESCRIPT_MODEL_IMPORT =
  /^import \{([^}]*)\} from ["']@mearman\/motes-wasm\/model["'];?/mu;
/** An import from the TypeScript engine or its model API at the start of a line. */
const TYPESCRIPT_MOTES_IMPORT =
  /^import (?:type )?\{[^}]*\} from ["']@mearman\/motes-wasm(?:\/model)?["'];?/mu;
/** An import of the Python model API at the start of a line. */
const PYTHON_MODEL_IMPORT = /^from motes\.model import /mu;
/** An import of the Python engine or its model API at the start of a line, which every model Pyodide runs makes. */
const PYTHON_MOTES_IMPORT = /^(?:import motes\b|from motes(?:\.model)? import )/mu;

/**
 * The language a model's code is written in, read from the engine it imports: the TypeScript engine or its model API, or the Python engine or its model API.
 * @param source - The code.
 * @returns The language, or undefined for code that imports neither engine.
 */
export function codeLanguageOf(source: string): CodeLanguage | undefined {
  if (TYPESCRIPT_MOTES_IMPORT.test(source)) {
    return "typescript";
  }

  return PYTHON_MOTES_IMPORT.test(source) ? "python" : undefined;
}

/** What a model's code imports, said of code that is none. */
export const MODEL_CODE_IMPORTS =
  'A model written in TypeScript imports what it uses from "@mearman/motes-wasm/model", and one written in Python from motes.model.';

/**
 * Whether code runs on the stage: code written with the model API of its language, whose `build` gives a world with the layers and metrics the stage draws. Code that builds a `World` with the engine alone gives none.
 * @param source - The code, in either language.
 * @returns Whether it imports a model API.
 */
export function runsOnStage(source: string): boolean {
  return TYPESCRIPT_MODEL_IMPORT.test(source) || PYTHON_MODEL_IMPORT.test(source);
}

/** Each language by the name the page gives it, which also names its code view. */
export const LANGUAGE_NAMES: Readonly<Record<CodeLanguage, string>> = {
  python: "Python",
  typescript: "TypeScript",
};
