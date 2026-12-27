import type { ApiTypes } from "@mearman/motes/blocks";

/** The TypeScript library declarations, each loaded as text when asked for. */
const LIBRARIES = import.meta.glob<string>("../../node_modules/typescript/lib/lib.*.d.ts", {
  import: "default",
  query: "?raw",
});
/** The engine package's manifest and the sources its declarations are, each loaded as text when asked for: a model imports the engine by its package name, `@mearman/motes-wasm`, and the model API by its subpath, `@mearman/motes-wasm/model`. */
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

async function loadModules(): Promise<Record<string, string>> {
  return {
    ...(await loadAll(ENGINE, (path) => `${ENGINE_DIRECTORY}${path.slice(ENGINE_PREFIX.length)}`)),
    ...(await loadAll(STUBS, (path) => `/${path.slice(STUB_PREFIX.length)}`)),
  };
}

/**
 * Loads the declarations the editor's palette checks a model against: the TypeScript library, the engine package installed at `/node_modules/@mearman/motes-wasm/` so a model imports it by name, and the stubs of the motes Python package at `/motes/`. Vite splits them into their own chunks, fetched only when this is called. Nothing is remembered between calls: the palette's server keeps the service made from the declarations and asks again only after a load that failed.
 * @returns The declarations.
 * @throws Error when a chunk cannot be fetched.
 */
export async function loadMotesApiTypes(): Promise<ApiTypes> {
  return {
    libraries: await loadAll(LIBRARIES, (path) => path.slice(LIBRARY_PREFIX.length)),
    modules: await loadModules(),
  };
}
