import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

/** One textual change that makes a source file behave wrongly: the exact text to find (which must occur once) and its replacement. */
export interface Mutation {
  readonly name: string;
  readonly from: string;
  readonly to: string;
}

const RELATIVE_IMPORT = /(from\s+")(\.{1,2}\/[^"]+)(")/g;

/**
 * Loads a copy of a source module with one mutation applied, so a test can prove that it fails when a behaviour is broken. The copy is written to a fresh temporary directory with its relative imports pointing at the originals.
 * @param source - The absolute path of the module to mutate.
 * @param mutation - The change to make.
 * @param check - A type predicate that accepts the loaded module's exports.
 * @returns The mutated module's exports.
 * @throws Error when `mutation.from` does not occur exactly once in the source or the predicate rejects the module.
 */
export async function loadMutant<Exports>(
  source: string,
  mutation: Mutation,
  check: (loaded: unknown) => loaded is Exports,
): Promise<Exports> {
  const original = readFileSync(source, "utf8");
  const occurrences = original.split(mutation.from).length - 1;
  if (occurrences !== 1) {
    throw new Error(
      `mutation "${mutation.name}" matches ${String(occurrences)} places in ${source}`,
    );
  }
  const mutated = original
    .replace(mutation.from, () => mutation.to)
    .replaceAll(
      RELATIVE_IMPORT,
      (_, open: string, specifier: string, close: string) =>
        `${open}${pathToFileURL(path.resolve(path.dirname(source), specifier)).href}${close}`,
    );
  const directory = mkdtempSync(path.join(tmpdir(), "motes-mutant-"));
  try {
    const file = path.join(directory, path.basename(source));
    writeFileSync(file, mutated);
    const loaded: unknown = await import(pathToFileURL(file).href);
    if (!check(loaded)) {
      throw new Error(`the mutant of ${source} does not export what the test needs`);
    }

    return loaded;
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
