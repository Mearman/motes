import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { paletteFor, typescriptLanguage } from "../src/blocks/index.ts";
import type { ApiTypes, PaletteEntry } from "../src/blocks/index.ts";

const ROOT = join(import.meta.dirname, "..");
const LIBRARY = join(ROOT, "node_modules", "typescript", "lib");
const LIBRARY_FILE = /^lib\..*\.d\.ts$/;
/** Loading the library and checking a program against it is slow on a loaded machine. */
const CHECK_TIMEOUT_MS = 120_000;

const ENGINE = join(ROOT, "packages", "motes-wasm");
/** Where the engine package is installed in the files a program is checked against, as the app installs it. */
const ENGINE_DIRECTORY = "/node_modules/@mearman/motes-wasm";

/**
 * The engine package's manifest and sources, at the paths a bare import of its name resolves to.
 * @returns The files by path.
 */
function enginePackage(): Record<string, string> {
  const sources = join(ENGINE, "src");
  const found: Record<string, string> = {
    [`${ENGINE_DIRECTORY}/package.json`]: readFileSync(join(ENGINE, "package.json"), "utf8"),
  };
  for (const name of readdirSync(sources)) {
    if (name.endsWith(".ts")) {
      found[`${ENGINE_DIRECTORY}/src/${name}`] = readFileSync(join(sources, name), "utf8");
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

function named(entries: readonly PaletteEntry[], name: string): PaletteEntry | undefined {
  return entries.find((entry) => entry.name === name);
}

describe("typed palette", () => {
  it(
    "offers the members of a value's type after a dot, methods as calls",
    async () => {
      const program = "const answer = 42;\nconst list = [answer];\nlist.";
      const { entries } = await paletteFor(typescriptLanguage, program, API);
      expect(named(entries, "map")).toMatchObject({
        blockKind: "CallExpression",
        kind: "method",
        snippet: "map()",
      });
      expect(named(entries, "length")).toMatchObject({ blockKind: "Identifier", kind: "property" });
      expect(named(entries, "answer")).toBeUndefined();
    },
    CHECK_TIMEOUT_MS,
  );

  it(
    "offers the names in scope at the top level, the program's own first",
    async () => {
      const { entries } = await paletteFor(typescriptLanguage, "const answer = 42;\n", API);
      expect(named(entries, "answer")).toMatchObject({ kind: "const", snippet: "answer" });
      expect(named(entries, "Math")).toBeDefined();
      expect(named(entries, "document")).toBeUndefined();
      expect(entries.findIndex((entry) => entry.name === "answer")).toBeLessThan(
        entries.findIndex((entry) => entry.name === "Math"),
      );
    },
    CHECK_TIMEOUT_MS,
  );

  it(
    "types a model against the motes API",
    async () => {
      const program = readFileSync(join(ROOT, "examples", "typescript", "life.ts"), "utf8");
      const fileName = "/examples/typescript/life.ts";
      const position = program.indexOf("context.space") + "context.".length;
      const palette = await paletteFor(typescriptLanguage, program, API, { fileName, position });
      expect(palette.diagnostics).toEqual([]);
      expect(named(palette.entries, "space")).toBeDefined();
      expect(named(palette.entries, "read")).toMatchObject({ snippet: "read()" });
    },
    CHECK_TIMEOUT_MS,
  );

  it(
    "reports syntax and type errors with their spans",
    async () => {
      const typeError = await paletteFor(typescriptLanguage, 'const count: number = "one";\n', API);
      expect(typeError.diagnostics).toMatchObject([
        { length: "count".length, severity: "error", start: "const ".length, syntactic: false },
      ]);
      const syntaxError = await paletteFor(typescriptLanguage, "const = ;\n", API);
      expect(syntaxError.diagnostics.some((diagnostic) => diagnostic.syntactic)).toBe(true);
    },
    CHECK_TIMEOUT_MS,
  );
});
