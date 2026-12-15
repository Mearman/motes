import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { z } from "zod";
import {
  ciTypechecks,
  uncheckedProjects,
  type PackageScripts,
} from "./support/typecheck-projects.ts";

const ROOT = join(import.meta.dirname, "..");

/**
 * Every tracked file matching a pathspec.
 * @param pathspecs - Git pathspecs.
 * @returns The paths relative to the repository root.
 */
function trackedFiles(...pathspecs: readonly string[]): string[] {
  return execFileSync("git", ["ls-files", "--", ...pathspecs], { cwd: ROOT, encoding: "utf8" })
    .split("\n")
    .filter((path) => path !== "");
}

const PACKAGE = z.object({
  name: z.string().optional(),
  scripts: z.record(z.string(), z.string()).optional(),
});

/** Every tracked package, with its scripts. */
function repositoryPackages(): readonly PackageScripts[] {
  return trackedFiles("package.json", "*/package.json").map((path) => {
    const parsed = PACKAGE.parse(JSON.parse(readFileSync(join(ROOT, path), "utf8")));

    return {
      directory: dirname(path) === "." ? "" : dirname(path),
      name: parsed.name,
      scripts: parsed.scripts ?? {},
    };
  });
}

const WORKFLOW = z.object({
  jobs: z.record(
    z.string(),
    z
      .object({ steps: z.array(z.object({ run: z.string().optional() }).loose()).optional() })
      .loose(),
  ),
});

/** Every command the CI workflow runs, one per line of a `run` step. */
function ciCommands(): readonly string[] {
  const workflow = WORKFLOW.parse(
    parse(readFileSync(join(ROOT, ".github", "workflows", "ci.yml"), "utf8")),
  );

  return Object.values(workflow.jobs)
    .flatMap((job) => job.steps ?? [])
    .flatMap((step) => (step.run ?? "").split("\n"))
    .map((line) => line.trim())
    .filter((line) => line !== "");
}

/** The typechecks the CI runs, each tsconfig once. */
function checks(): ReturnType<typeof ciTypechecks> {
  return ciTypechecks(repositoryPackages(), ciCommands());
}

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
function parseProject(project: string): ts.ParsedCommandLine {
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
      checks().flatMap((check) =>
        parseProject(check.project).fileNames.map((name) => relative(ROOT, name)),
      ),
    );
    const missing = configFiles().filter((file) => !covered.has(file));
    expect(missing).toEqual([]);
  });

  it("checks those projects without producing any output", () => {
    expect(checks().length).toBeGreaterThan(0);
    for (const check of checks()) {
      const options = parseProject(check.project).options;
      if (!check.noEmitFlag) {
        expect(options.noEmit, check.project).toBe(true);
        expect(options.composite, check.project).toBeUndefined();
        expect(options.declaration, check.project).toBeUndefined();
      }
    }
  });

  it("names every tracked tsconfig in a typecheck the CI runs", () => {
    expect(trackedFiles("*tsconfig*.json").length).toBeGreaterThan(1);
    expect(
      uncheckedProjects(trackedFiles("*tsconfig*.json"), repositoryPackages(), ciCommands()),
    ).toEqual([]);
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
        {
          directory: "",
          name: "root",
          scripts: { "typecheck:x": "tsc --noEmit --project packages/x" },
        },
      ];
      expect(
        uncheckedProjects(["packages/x/tsconfig.json"], named, ["pnpm run typecheck:x"]),
      ).toEqual([]);
    });
  });
});
