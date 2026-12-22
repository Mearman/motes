import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { errorFileNames, missingFileNames } from "./support/error-file-names.ts";
import { budgetFor } from "./support/test-budget.ts";

const ROOT = join(import.meta.dirname, "..");

/** What parsing one tracked TypeScript source and reading its error messages costs on an idle host in milliseconds, taken as the slowest of repeated runs there over the whole tree. */
const MS_PER_SOURCE = 2;

/**
 * Every file the repository tracks.
 * @returns The paths, relative to the root.
 */
function trackedFiles(): readonly string[] {
  return execFileSync("git", ["ls-files", "-z"], { cwd: ROOT, encoding: "utf8" })
    .split("\0")
    .filter((path) => path !== "");
}

const TRACKED = trackedFiles();
const SOURCES = TRACKED.filter((path) => /\.tsx?$/u.test(path));

describe("the files error messages name", () => {
  it(
    "are files the repository holds, in every tracked TypeScript source",
    { timeout: budgetFor(SOURCES.length, MS_PER_SOURCE) },
    () => {
      const sources = SOURCES.map((path) => ({
        path,
        text: readFileSync(join(ROOT, path), "utf8"),
      }));
      expect(missingFileNames(sources, TRACKED)).toEqual([]);
    },
  );
});

describe("the reading of error messages", () => {
  const named = (text: string): readonly string[] =>
    errorFileNames({ path: "test/x.ts", text }).map(({ name }) => name);

  it("reads the names in a constructed error, a template's text and the message of an expectation", () => {
    expect(
      named(
        [
          'throw new Error("models.json is missing");',
          "throw new TypeError(`the baseline of ${id} in crates/motes/tests/golden/v3_manifest.json`);",
          'expect(value, "see test/support/baselines.ts").toBe(1);',
          'expect.soft(value, "see corpus.json").toBe(1);',
        ].join("\n"),
      ),
    ).toEqual([
      "models.json",
      "crates/motes/tests/golden/v3_manifest.json",
      "test/support/baselines.ts",
      "corpus.json",
    ]);
  });

  it("leaves out a name built around a substitution, a glob, a usage placeholder and a string that is no error message", () => {
    expect(
      named(
        [
          "throw new Error(`${id}.expected.json is missing`);",
          'throw new Error("no file matches *.e2e.spec.ts");',
          'throw new Error("usage: check <report.json>");',
          'const file = "models.json";',
          'expect(value).toBe("models.json");',
        ].join("\n"),
      ),
    ).toEqual([]);
  });

  it("finds a name no tracked file answers to, and accepts a bare name or a path relative to a directory", () => {
    const sources = [
      {
        path: "test/x.ts",
        text: [
          'throw new Error("models.json is missing");',
          'throw new Error("v3_manifest.json is missing");',
          'throw new Error("tests/golden/v3_manifest.json is missing");',
        ].join("\n"),
      },
    ];
    expect(missingFileNames(sources, ["crates/motes/tests/golden/v3_manifest.json"])).toEqual([
      { name: "models.json", where: "test/x.ts:1" },
    ]);
  });
});
