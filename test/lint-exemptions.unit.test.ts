import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";

const ROOT = join(import.meta.dirname, "..");

/**
 * The switch-offs a linter or type checker honours, one pattern per language, built from parts so that this file does not match itself.
 * A source file passes only when none of its lines matches a pattern for its language, apart from the listed exemptions.
 */
const SWITCH_OFFS: ReadonlyMap<RegExp, RegExp> = new Map([
  [
    /\.(?:ts|tsx|mjs|js)$/u,
    new RegExp(
      [
        ["eslint", "disable"].join("-"),
        ["@ts", "ignore"].join("-"),
        ["@ts", "nocheck"].join("-"),
        ["@ts", "expect", "error"].join("-"),
      ].join("|"),
      "u",
    ),
  ],
  [
    /\.rs$/u,
    new RegExp(String.raw`#!?\[(?:${["al", "low"].join("")}|${["ex", "pect"].join("")})\s*\(`, "u"),
  ],
  [
    /\.pyi?$/u,
    new RegExp(
      [
        ["#", "noqa"].join(" "),
        ["#", "type:", "ignore"].join(" "),
        ["#", "ruff:", "noqa"].join(" "),
        ["#", "pyright:", "ignore"].join(" "),
      ].join("|"),
      "u",
    ),
  ],
  [
    /(?:pyproject|Cargo)\.toml$/u,
    new RegExp(
      [
        String.raw`^\s*(?:extend-)?(?:per-file-)?${["ig", "nore"].join("")}s?\s*=`,
        String.raw`^\s*${["ig", "norelist"].join("")}\s*=`,
        String.raw`^\s*${["ignore", "errors"].join("_")}\s*=`,
        String.raw`^\s*${["ignore", "missing", "imports"].join("_")}\s*=`,
        String.raw`^\s*${["disable", "error", "code"].join("_")}\s*=`,
        String.raw`=\s*"${["al", "low"].join("")}"`,
      ].join("|"),
      "u",
    ),
  ],
]);

/** The one place an exemption is listed: each entry names the file, a fragment of the line, how many such lines the file may hold, why the check cannot be satisfied in code and the evidence for that. */
const EXEMPTIONS = z
  .object({
    allowed: z.array(
      z.object({
        count: z.number().int().positive(),
        evidence: z.string().min(1),
        fragment: z.string().min(1),
        path: z.string().min(1),
        reason: z.string().min(1),
      }),
    ),
  })
  .strict()
  .parse(JSON.parse(readFileSync(join(import.meta.dirname, "lint-exemptions.json"), "utf8")));

/**
 * Every tracked file a switch-off could appear in, with its lines.
 * @returns Each `path:line text` where a line matches the pattern for its language.
 */
function findings(): string[] {
  return execFileSync("git", ["ls-files", "-z"], { cwd: ROOT, encoding: "utf8" })
    .split("\0")
    .filter((path) => path !== "")
    .flatMap((path) => {
      const pattern = [...SWITCH_OFFS].find(([files]) => files.test(path))?.[1];
      if (pattern === undefined) {
        return [];
      }

      return readFileSync(join(ROOT, path), "utf8")
        .split("\n")
        .flatMap((line, index) =>
          pattern.test(line) ? [`${path}:${String(index + 1)}: ${line.trim()}`] : [],
        );
    });
}

/**
 * The findings an exemption covers.
 * @param entry - A listed exemption.
 * @param found - Every finding.
 * @returns The findings in the entry's file that contain its fragment.
 */
function coveredBy(
  entry: (typeof EXEMPTIONS.allowed)[number],
  found: readonly string[],
): readonly string[] {
  return found.filter(
    (finding) => finding.startsWith(`${entry.path}:`) && finding.includes(entry.fragment),
  );
}

describe("lint and type-check exemptions", () => {
  it("are not listed at all: the allowlist is empty, so every check is satisfied in code or configuration", () => {
    expect(EXEMPTIONS.allowed).toEqual([]);
  });

  it("are absent from every tracked source, configuration and stub, apart from the listed ones", () => {
    const found = findings();
    const covered = new Set(EXEMPTIONS.allowed.flatMap((entry) => coveredBy(entry, found)));
    expect(found.filter((finding) => !covered.has(finding))).toEqual([]);
  });

  it("number exactly what each listed exemption allows, so a fixed one leaves the list and a new one is refused", () => {
    const found = findings();
    const counts = EXEMPTIONS.allowed.map((entry) => ({
      allowed: entry.count,
      found: coveredBy(entry, found).length,
      path: entry.path,
    }));
    expect(counts.filter((count) => count.allowed !== count.found)).toEqual([]);
  });

  it("recognise each switch-off in the form it takes in its language", () => {
    const sample = (name: string): RegExp | undefined =>
      [...SWITCH_OFFS].find(([files]) => files.test(name))?.[1];
    expect(sample("a.ts")?.test(`// ${["@ts", "expect", "error"].join("-")}`)).toBe(true);
    expect(sample("a.rs")?.test(`#[${["al", "low"].join("")}(clippy::x)]`)).toBe(true);
    expect(sample("a.rs")?.test(`#![${["al", "low"].join("")}(clippy::x)]`)).toBe(true);
    expect(sample("a.pyi")?.test(`x  # ${["no", "qa"].join("")}: A002`)).toBe(true);
    expect(sample("a.py")?.test(`x  # ${["type", "ignore"].join(": ")}`)).toBe(true);
    expect(sample("pyproject.toml")?.test(`per-file-${["ig", "nores"].join("")} = {}`)).toBe(true);
  });
});
