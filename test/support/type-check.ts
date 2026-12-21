import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { loadPaletteService } from "../../src/blocks/index.ts";
import type { ApiTypes, SourceDiagnostic } from "../../src/blocks/index.ts";

const ROOT = join(import.meta.dirname, "..", "..");
const LIBRARY = join(ROOT, "node_modules", "typescript", "lib");
const LIBRARY_FILE = /^lib\..*\.d\.ts$/u;
const ENGINE = join(ROOT, "packages", "motes-wasm");
/** Where the engine package is installed in the files a program is checked against, as the app installs it (`app/src/editor/api-types.ts`). */
const ENGINE_DIRECTORY = "/node_modules/@mearman/motes-wasm";
/** The path the app checks the TypeScript view's program at (`app/src/document-editor/type-check.ts`). */
const FILE_NAME = "/model.ts";
/** What loading the library and checking one program against it costs on an idle host in milliseconds, taken as the slowest of repeated runs there. The first check of a process pays the load of the library, so a test that checks several programs counts each at this cost. */
export const MS_PER_CHECK = 1900;

/**
 * The engine package's manifest and every source under `src`, at the paths the app installs them at.
 * @returns The files by path.
 */
function enginePackage(): Record<string, string> {
  const sources = join(ENGINE, "src");
  const found: Record<string, string> = {
    [`${ENGINE_DIRECTORY}/package.json`]: readFileSync(join(ENGINE, "package.json"), "utf8"),
  };
  for (const entry of readdirSync(sources, { recursive: true, withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith(".ts")) {
      const path = join(entry.parentPath, entry.name);
      found[`${ENGINE_DIRECTORY}/src/${relative(sources, path)}`] = readFileSync(path, "utf8");
    }
  }

  return found;
}

const API: ApiTypes = {
  libraries: Object.fromEntries(
    readdirSync(LIBRARY)
      .filter((name) => LIBRARY_FILE.test(name))
      .map((name) => [name, readFileSync(join(LIBRARY, name), "utf8")]),
  ),
  modules: enginePackage(),
};

/**
 * The diagnostics the app's TypeScript view gets for a program: the TypeScript language service's, against the engine package's declarations, in the checker's strict configuration.
 * @param text - The program.
 * @param fileName - The path the program is checked at.
 * @returns The diagnostics.
 */
export async function diagnosticsOf(
  text: string,
  fileName = FILE_NAME,
): Promise<readonly SourceDiagnostic[]> {
  const { diagnostics } = await (await loadPaletteService(API)).paletteFor(text, { fileName });

  return diagnostics;
}

/**
 * The problems the app's TypeScript view marks in a program.
 * @param text - The printed program.
 * @returns One line for each, with its severity and its first message line.
 */
export async function typeProblems(text: string): Promise<string[]> {
  return (await diagnosticsOf(text)).map(
    (problem) => `${problem.severity}: ${problem.message.split("\n", 1).join("")}`,
  );
}
