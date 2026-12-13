import { readFileSync } from "node:fs";
import { join } from "node:path";
import { build } from "esbuild";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..");

interface PackageJson {
  readonly exports: Readonly<Record<string, string | { readonly default: string }>>;
}

function readPackage(): PackageJson {
  const parsed: unknown = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
  if (typeof parsed !== "object" || parsed === null || !("exports" in parsed)) {
    throw new Error("package.json has no exports");
  }

  return parsed as PackageJson;
}

/** An entry of the engine package's build, as a path of the bundle's inputs ends. */
const ENGINE_ENTRY = /motes-wasm\/pkg\/(?<entry>browser|node)\.js$/u;
/** The entries that run nothing of the engine: the block editor's model works on source text alone, and the document is data with the code to check and share it. */
const ENGINE_FREE = new Set(["./blocks", "./document"]);

/** The entries a browser may import: every export except the one that is allowed to use Node. */
const NODE_ONLY = new Set(["./node"]);

describe("isomorphic entries", () => {
  // A string target is a data file (the document's JSON Schema), not a module to bundle.
  const entries = Object.entries(readPackage().exports).flatMap(([name, target]) =>
    typeof target === "string" || NODE_ONLY.has(name) ? [] : [[name, target] as const],
  );

  it("exports at least the core", () => {
    expect(entries.map(([name]) => name)).toContain(".");
  });

  for (const [name, target] of entries) {
    it(`bundles ${name} for the browser with no Node built-in`, async () => {
      const source = target.default.replace("./dist/", "src/").replace(/\.js$/, ".ts");
      // `typescript` is an optional peer: it is a browser-capable library the page loads itself, not part of what is checked here.
      const result = await build({
        bundle: true,
        entryPoints: [join(ROOT, source)],
        external: ["typescript"],
        format: "esm",
        logLevel: "silent",
        metafile: true,
        platform: "browser",
        write: false,
      });
      expect(result.errors).toEqual([]);
      const imported = Object.values(result.metafile.inputs).flatMap((input) =>
        input.imports.map((entry) => entry.path),
      );
      expect(imported.filter((path) => path.startsWith("node:"))).toEqual([]);
      // The engine runs in the browser through its browser entry, which fetches its WebAssembly beside it, never through the Node entry that reads the file from disk.
      const engineEntries = Object.keys(result.metafile.inputs)
        .map((path) => ENGINE_ENTRY.exec(path)?.groups?.entry)
        .filter((entry) => entry !== undefined);
      expect(engineEntries).toEqual(ENGINE_FREE.has(name) ? [] : ["browser"]);
    });
  }
});
