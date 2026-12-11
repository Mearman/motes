import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dirname, "..", "..");
/** The fixtures that between them use every kind of syntax, kept as plain text because they are deliberately unusual or broken source, each named for the dialect it is parsed as: TypeScript (which allows type assertions with angle brackets) and TSX (which uses the same brackets for elements) cannot share a file. */
export const SINKS = ["kitchen-sink.ts", "kitchen-sink.tsx", "broken.ts"];
const FIXTURES = join(ROOT, "test", "fixtures");
/** The most files taken from each dependency directory, to keep the corpus a fixed, bounded sample. */
const NODE_TYPES_SAMPLE = 12;
const VITEST_DIST_SAMPLE = 8;
const ESLINT_RULES_SAMPLE = 12;
/** Parsing the whole corpus is slow on a loaded machine. */
export const CORPUS_TIMEOUT_MS = 120_000;

/**
 * Reads one of the kitchen-sink fixtures.
 * @param name - A name from {@link SINKS}.
 * @returns Its text.
 */
export function readFixture(name: string): string {
  return readFileSync(join(FIXTURES, `${name}.txt`), "utf8");
}
const SOURCE_FILE = /\.(?:ts|tsx|js|mjs|cjs|jsx)$/;

function filesUnder(directory: string, limit: number): string[] {
  const found: string[] = [];
  const visit = (current: string): void => {
    for (const entry of readdirSync(current)) {
      const path = join(current, entry);
      if (entry === "node_modules" || entry === "dist" || entry.startsWith(".")) {
        continue;
      }
      if (statSync(path).isDirectory()) {
        visit(path);
      } else if (SOURCE_FILE.test(entry) && found.length < limit) {
        found.push(path);
      }
    }
  };
  visit(directory);

  return found;
}

/**
 * A corpus of real code: this repository's own sources and tests, the TypeScript library declarations (generics, overloads, interfaces and namespaces at scale), declaration files of dependencies, and plain JavaScript.
 * @returns The absolute paths of the files.
 */
export function corpus(): string[] {
  const modules = join(ROOT, "node_modules");

  return [
    ...filesUnder(join(ROOT, "src"), Infinity),
    ...filesUnder(join(ROOT, "test"), Infinity),
    ...filesUnder(join(ROOT, "app", "src"), Infinity),
    join(modules, "typescript", "lib", "lib.es5.d.ts"),
    join(modules, "typescript", "lib", "lib.es2023.array.d.ts"),
    join(modules, "typescript", "lib", "lib.dom.d.ts"),
    ...filesUnder(join(modules, "@types", "node"), NODE_TYPES_SAMPLE),
    ...filesUnder(join(modules, "vitest", "dist"), VITEST_DIST_SAMPLE),
    ...filesUnder(join(modules, "eslint", "lib", "rules"), ESLINT_RULES_SAMPLE),
  ];
}
