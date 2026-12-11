import { readFileSync } from "node:fs";
import { join } from "node:path";
import { build } from "esbuild";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..");

interface PackageJson {
  readonly exports: Readonly<Record<string, { readonly default: string }>>;
}

function readPackage(): PackageJson {
  const parsed: unknown = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
  if (typeof parsed !== "object" || parsed === null || !("exports" in parsed)) {
    throw new Error("package.json has no exports");
  }

  return parsed as PackageJson;
}

/** The entries a browser may import: every export except the one that is allowed to use Node. */
const NODE_ONLY = new Set(["./node"]);

describe("isomorphic entries", () => {
  const entries = Object.entries(readPackage().exports).filter(([name]) => !NODE_ONLY.has(name));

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
    });
  }
});
