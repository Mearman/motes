import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const ROOT = join(import.meta.dirname, "..", "..");
/** The programs of the models the block dialect cannot express, one TypeScript and one Python file each. */
export const PROGRAMS = join(ROOT, "src", "models", "programs");
/** Where a program's text is written to be imported, inside the repository so that its import of the engine resolves. */
const OUTPUT = join(ROOT, ".cache", "programs");

/**
 * Loads a model's TypeScript program as a module: its text is written to a `.ts` file under `.cache`, which Node and Vitest then import.
 * @param id - The model's id.
 * @returns The module's exports.
 */
export async function loadProgram(id: string): Promise<object> {
  mkdirSync(OUTPUT, { recursive: true });
  const file = join(OUTPUT, `${id}.ts`);
  writeFileSync(file, readFileSync(join(PROGRAMS, `${id}.ts.txt`), "utf8"));
  const loaded: unknown = await import(pathToFileURL(file).href);
  if (typeof loaded !== "object" || loaded === null) {
    throw new TypeError(`the program of ${id} is not a module`);
  }

  return loaded;
}
