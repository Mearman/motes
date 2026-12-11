import type { ApiTypes } from "@mearman/motes/blocks";

/** The TypeScript library declarations, each loaded as text on first use. */
const LIBRARIES = import.meta.glob<string>("../../node_modules/typescript/lib/lib.*.d.ts", {
  import: "default",
  query: "?raw",
});
/** The motes library's sources, each loaded as text on first use. */
const MODULES = import.meta.glob<string>("../../../src/**/*.ts", {
  import: "default",
  query: "?raw",
});
/** The stubs of the motes Python package, which the Python palette reads. */
const STUBS = import.meta.glob<string>("../../../crates/motes-py/python/motes/*.pyi", {
  import: "default",
  query: "?raw",
});
const LIBRARY_PREFIX = "../../node_modules/typescript/lib/";
const MODULE_PREFIX = "../../../";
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

/**
 * Loads the declarations the editor's palette checks a model against: the TypeScript library and the motes sources, which a model imports by the same relative paths as in the repository (`/src/models/<model>.ts` importing `../core/world.ts`), and the stubs of the motes Python package at `/motes/`. Vite splits them into their own chunks, fetched only when the editor first asks.
 * @returns The declarations, loaded once.
 */
export async function loadMotesApiTypes(): Promise<ApiTypes> {
  loaded ??= (async () => ({
    libraries: await loadAll(LIBRARIES, (path) => path.slice(LIBRARY_PREFIX.length)),
    modules: {
      ...(await loadAll(MODULES, (path) => `/${path.slice(MODULE_PREFIX.length)}`)),
      ...(await loadAll(STUBS, (path) => `/${path.slice(STUB_PREFIX.length)}`)),
    },
  }))();

  return loaded;
}
