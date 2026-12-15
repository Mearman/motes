import { execFileSync } from "node:child_process";
import { dirname, join, relative } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { uncheckedProjects } from "./support/typecheck-projects.ts";

const ROOT = join(import.meta.dirname, "..");
const PROJECTS = ["tsconfig.json", "app/tsconfig.json"];

/**
 * Every tracked TypeScript configuration file, relative to the repository root.
 * @returns The `*.config.ts` paths, in git order.
 */
function configFiles(): string[] {
  return execFileSync("git", ["ls-files", "*.config.ts"], { cwd: ROOT, encoding: "utf8" })
    .split("\n")
    .filter((path) => path !== "");
}

/**
 * Reads a tsconfig the way the compiler does.
 * @param project - The tsconfig path relative to the repository root.
 * @returns The parsed options and the files its program would check.
 */
function parse(project: string): ts.ParsedCommandLine {
  const path = join(ROOT, project);
  const read = ts.readConfigFile(path, (file) => ts.sys.readFile(file));

  return ts.parseJsonConfigFileContent(read.config, ts.sys, dirname(path));
}

describe("typechecked configuration files", () => {
  it("finds the configuration files this guard protects", () => {
    expect(configFiles()).toContain("eslint.config.ts");
    expect(configFiles()).toContain("release.config.ts");
    expect(configFiles()).toContain("app/vite.config.ts");
  });

  it("covers every tracked .config.ts file in a type-checking project", () => {
    const covered = new Set(
      PROJECTS.flatMap((project) => parse(project).fileNames.map((name) => relative(ROOT, name))),
    );
    const missing = configFiles().filter((file) => !covered.has(file));
    expect(missing).toEqual([]);
  });

  it("checks those projects without producing any output", () => {
    for (const project of PROJECTS) {
      const options = parse(project).options;
      expect(options.noEmit, project).toBe(true);
      expect(options.composite, project).toBeUndefined();
      expect(options.declaration, project).toBeUndefined();
    }
  });

  describe("every tracked tsconfig", () => {
    const packages = [
      { directory: "", name: "root", scripts: { typecheck: "tsc --noEmit -p tsconfig.json" } },
      { directory: "app", name: "app", scripts: { typecheck: "tsc --noEmit" } },
    ];
    const tracked = ["tsconfig.json", "app/tsconfig.json", "tsconfig.stray.json"];

    it("is named by a typecheck the CI runs, so a new one left out is found", () => {
      expect(
        uncheckedProjects(tracked, packages, ["pnpm typecheck", "pnpm --filter app typecheck"]),
      ).toEqual(["tsconfig.stray.json"]);
    });

    it("is not covered by a typecheck script the CI never runs", () => {
      expect(uncheckedProjects(["app/tsconfig.json"], packages, ["pnpm typecheck"])).toEqual([
        "app/tsconfig.json",
      ]);
    });

    it("is covered when a script names it with --project, in any package", () => {
      const named = [
        { directory: "", name: "root", scripts: { check: "tsc --noEmit --project packages/x" } },
      ];
      expect(uncheckedProjects(["packages/x/tsconfig.json"], named, ["pnpm run check"])).toEqual(
        [],
      );
    });
  });
});
