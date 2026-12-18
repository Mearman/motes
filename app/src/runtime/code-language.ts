import type { CodeLanguage } from "../document-editor/controller.ts";

/** The one import of the TypeScript model API's functions that a program the stage loads starts a line with: `loadProgram` rewrites it to read the API this bundle carries. */
export const TYPESCRIPT_MODEL_IMPORT = /^import \{([^}]*)\} from "@mearman\/motes-wasm\/model";/mu;
/** An import of the Python engine or its model API at the start of a line, which every model Pyodide runs makes. */
const PYTHON_MOTES_IMPORT = /^(?:import motes\b|from motes(?:\.model)? import )/mu;

/**
 * The language a model's code is written in, read from what it imports: the TypeScript model API, which the stage runs, or the Python engine, which Pyodide runs.
 * @param source - The code.
 * @returns The language, or undefined for code that imports neither, which neither can run.
 */
export function codeLanguageOf(source: string): CodeLanguage | undefined {
  if (TYPESCRIPT_MODEL_IMPORT.test(source)) {
    return "typescript";
  }

  return PYTHON_MOTES_IMPORT.test(source) ? "python" : undefined;
}

/** Each language by the name the page gives it, which also names its code view. */
export const LANGUAGE_NAMES: Readonly<Record<CodeLanguage, string>> = {
  python: "Python",
  typescript: "TypeScript",
};
