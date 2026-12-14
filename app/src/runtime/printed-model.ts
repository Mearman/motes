import { typescriptLanguage } from "@codemirror/lang-javascript";
import * as api from "@mearman/motes-wasm/model";
import type { ModelWorld, Values } from "@mearman/motes-wasm";

/** What a printed program exports: the function that builds its world from a seed and the parameters' values. */
export type BuildWorld = (seed: number, values?: Values) => ModelWorld;

/** The name the model API is published under while a printed program is loaded, which its rewritten import reads. */
const API_GLOBAL = "motesModelApi";
/** The printed program's one import, of the model API's functions, which a module loaded from text cannot resolve by its package name. */
const IMPORT = /^import \{([^}]*)\} from "@mearman\/motes-wasm\/model";/mu;

const loaded = new Map<string, Promise<BuildWorld>>();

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

/**
 * Loads a model's printed TypeScript, the program the TypeScript view shows, as a module and gives its `build`, so the stage runs exactly what the code shows: generated code, not an interpreter. The program is plain JavaScript in the motes dialect; its import of the model API is read from the API this bundle carries. A text loaded once is not loaded again.
 * @param source - The printed program.
 * @returns The program's `build`.
 * @throws Error when the text has no import of the model API or exports no `build`.
 */
export async function loadPrintedModel(source: string): Promise<BuildWorld> {
  const known = loaded.get(source);
  if (known !== undefined) {
    return known;
  }
  const loading = (async () => {
    if (!IMPORT.test(source)) {
      throw new Error("the program has no import of the model API");
    }
    Reflect.set(globalThis, API_GLOBAL, api);
    const module: unknown = await import(
      /* @vite-ignore */ `data:text/javascript;charset=utf-8,${encodeURIComponent(
        withoutTypes(source).replace(IMPORT, `const {$1} = globalThis.${API_GLOBAL};`),
      )}`
    );
    const build: unknown =
      typeof module === "object" && module !== null ? Reflect.get(module, "build") : undefined;
    if (!isBuild(build)) {
      throw new Error("the program exports no build");
    }

    return build;
  })();
  loaded.set(source, loading);

  return loading;
}
