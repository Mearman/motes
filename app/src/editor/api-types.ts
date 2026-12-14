import type { ApiTypes } from "@mearman/motes/blocks";

/** The TypeScript library declarations, each loaded as text on first use. */
const LIBRARIES = import.meta.glob<string>("../../node_modules/typescript/lib/lib.*.d.ts", {
  import: "default",
  query: "?raw",
});
/** The engine package's manifest and the sources its declarations are, each loaded as text on first use: a model imports the engine by its package name, `@mearman/motes-wasm`, and the model API by its subpath, `@mearman/motes-wasm/model`. */
const ENGINE = import.meta.glob<string>(
  ["../../../packages/motes-wasm/package.json", "../../../packages/motes-wasm/src/**/*.ts"],
  { import: "default", query: "?raw" },
);
/** The stubs of the motes Python package, which the Python palette reads. */
const STUBS = import.meta.glob<string>("../../../crates/motes-py/python/motes/*.pyi", {
  import: "default",
  query: "?raw",
});
const LIBRARY_PREFIX = "../../node_modules/typescript/lib/";
const ENGINE_PREFIX = "../../../packages/motes-wasm/";
/** Where the engine package is installed in the files a model is checked against, so a bare import of its name resolves there. */
const ENGINE_DIRECTORY = "/node_modules/@mearman/motes-wasm/";
const STUB_PREFIX = "../../../crates/motes-py/python/";

async function loadAll(
  files: Readonly<Record<string, () => Promise<string>>>,
  name: (path: string) => string,
): Promise<Record<string, string>> {
  const entries = await Promise.all(
    Object.entries(files).map(async ([path, load]) => [name(path), await load()] as const),
  );

  return Object.fromEntries(entries);
}

let loaded: Promise<ApiTypes> | undefined;
let loadedModules: Promise<ApiTypes> | undefined;

async function loadModules(): Promise<Record<string, string>> {
  return {
    ...(await loadAll(ENGINE, (path) => `${ENGINE_DIRECTORY}${path.slice(ENGINE_PREFIX.length)}`)),
    ...(await loadAll(STUBS, (path) => `/${path.slice(STUB_PREFIX.length)}`)),
  };
}

/**
 * Loads the declarations the editor's palette checks a model against: the TypeScript library, the engine package installed at `/node_modules/@mearman/motes-wasm/` so a model imports it by name, and the stubs of the motes Python package at `/motes/`. Vite splits them into their own chunks, fetched only when the editor first asks.
 * @returns The declarations, loaded once.
 */
export async function loadMotesApiTypes(): Promise<ApiTypes> {
  loaded ??= (async () => ({
    libraries: await loadAll(LIBRARIES, (path) => path.slice(LIBRARY_PREFIX.length)),
    modules: await loadModules(),
  }))();

  return loaded;
}

/**
 * Loads the declarations of the motes packages only, without the TypeScript library: what a palette that reads no TypeScript library, such as Python's, checks a model against.
 * @returns The declarations, loaded once.
 */
export async function loadMotesModuleTypes(): Promise<ApiTypes> {
  loadedModules ??= (async () => ({ libraries: {}, modules: await loadModules() }))();

  return loadedModules;
}
