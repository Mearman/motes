import { join } from "node:path";

/** The package name the app imports the library by. */
const PACKAGE = "@mearman/motes";

/**
 * Vite aliases that map the library's package name and each of its subpath entries to the source of that entry: the root is the core, and `@mearman/motes/<entry>` is `src/<entry>/index.ts`.
 * @param appRoot - The app's directory.
 * @returns The alias list, subpath entries first so the bare name does not shadow them.
 */
export function libraryAliases(
  appRoot: string,
): readonly { readonly find: RegExp; readonly replacement: string }[] {
  const sources = join(appRoot, "..", "src");

  return [
    { find: new RegExp(`^${PACKAGE}/([^/]+)$`), replacement: join(sources, "$1", "index.ts") },
    { find: new RegExp(`^${PACKAGE}$`), replacement: join(sources, "core", "index.ts") },
  ];
}
