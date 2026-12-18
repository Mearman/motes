import { typescriptLanguage } from "@codemirror/lang-javascript";
import * as api from "@mearman/motes-wasm/model";
import type { ModelDefinition, ModelWorld, Values } from "@mearman/motes-wasm";
import { TYPESCRIPT_MODEL_IMPORT as IMPORT } from "./code-language.ts";

/** What a printed program exports: the function that builds its world from a seed and the parameters' values. */
export type BuildWorld = (seed: number, values?: Values) => ModelWorld;

/** What a program written with the model API exports: `build`, and the model's `definition` when the program exports it, as a model written as code does and a printed program does not. */
export interface LoadedProgram {
  readonly build: BuildWorld;
  readonly definition: (() => ModelDefinition) | undefined;
}

/** The name the model API is published under while a program is loaded, which its rewritten import reads; the program's one import of the API's functions cannot be resolved by its package name from a module loaded from text. */
const API_GLOBAL = "motesModelApi";

const loaded = new Map<string, Promise<LoadedProgram>>();

/**
 * A printed program as the JavaScript it runs as: the type annotations the printer gives a routine's parameters and result taken out, found by the TypeScript grammar, and nothing else changed.
 * @param source - The printed TypeScript.
 * @returns The JavaScript.
 */
export function withoutTypes(source: string): string {
  const ranges: (readonly [number, number])[] = [];
  typescriptLanguage.parser.parse(source).iterate({
    enter: (node) => {
      if (node.name === "TypeAnnotation") {
        ranges.push([node.from, node.to]);

        return false;
      }

      return undefined;
    },
  });

  return ranges.reduceRight((text, [from, to]) => text.slice(0, from) + text.slice(to), source);
}

function isBuild(value: unknown): value is BuildWorld {
  return typeof value === "function";
}

function isDefinition(value: unknown): value is () => ModelDefinition {
  return typeof value === "function";
}

/**
 * Loads a program written with the model API as a module and gives its exports, so the stage runs exactly what the code shows: generated code or code written by hand, not an interpreter. Its import of the model API is read from the API this bundle carries, and its type annotations are taken out (`withoutTypes`). A text loaded once is not loaded again.
 * @param source - The program.
 * @returns The program's `build`, and its `definition` when it exports one.
 * @throws Error when the text has no import of the model API or exports no `build`, or the error loading the module raised.
 */
export async function loadProgram(source: string): Promise<LoadedProgram> {
  const known = loaded.get(source);
  if (known !== undefined) {
    return known;
  }
  const loading = (async (): Promise<LoadedProgram> => {
    if (!IMPORT.test(source)) {
      throw new Error("the program has no import of the model API");
    }
    Reflect.set(globalThis, API_GLOBAL, api);
    const module: unknown = await import(
      /* @vite-ignore */ `data:text/javascript;charset=utf-8,${encodeURIComponent(
        withoutTypes(source).replace(IMPORT, `const {$1} = globalThis.${API_GLOBAL};`),
      )}`
    );
    if (typeof module !== "object" || module === null) {
      throw new Error("the program is not a module");
    }
    const build: unknown = Reflect.get(module, "build");
    if (!isBuild(build)) {
      throw new Error("the program exports no build");
    }
    const definition: unknown = Reflect.get(module, "definition");

    return { build, definition: isDefinition(definition) ? definition : undefined };
  })();
  loaded.set(source, loading);

  return loading;
}

/**
 * Loads a model's printed TypeScript, the program the TypeScript view shows, and gives its `build` (`loadProgram`).
 * @param source - The printed program.
 * @returns The program's `build`.
 * @throws Error when the text has no import of the model API or exports no `build`.
 */
export async function loadPrintedModel(source: string): Promise<BuildWorld> {
  return (await loadProgram(source)).build;
}
