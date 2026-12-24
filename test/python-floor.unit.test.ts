import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { isRecord, jobs, ROOT, stepsOf } from "./support/workflow.ts";

const CRATE = join("crates", "motes-py");
/** The CI job that tests the Python package on each operating system and interpreter. */
const PYTHON_JOB = "python";

/**
 * Finds the one place a file states something.
 * @param path - The file, from the root of the repository.
 * @param pattern - What states it, with the stated text as its first group.
 * @returns The stated text.
 */
function stated(path: string, pattern: Readonly<RegExp>): string {
  const found = [...readFileSync(join(ROOT, path), "utf8").matchAll(pattern)];
  const text = found[0]?.[1];
  if (found.length !== 1 || text === undefined) {
    throw new Error(`${path} matches ${pattern.source} ${String(found.length)} times, not once`);
  }

  return text;
}

/**
 * The minor version of a Python 3 release.
 * @param version - The release, such as `3.13`.
 * @returns The number after `3.`.
 */
function minorOf(version: string): number {
  const minor = /^3\.(\d+)$/u.exec(version)?.[1];
  if (minor === undefined) {
    throw new Error(`${version} is not a Python 3 release`);
  }

  return Number(minor);
}

/**
 * The interpreter of every leg of the Python job.
 * @returns Each leg's Python release.
 */
function testedPythons(): readonly string[] {
  const strategy = jobs().get(PYTHON_JOB)?.strategy;
  const matrix = isRecord(strategy) ? strategy.matrix : undefined;
  const legs = isRecord(matrix) ? matrix.include : undefined;
  if (!Array.isArray(legs) || legs.length === 0) {
    throw new Error(`job ${PYTHON_JOB} has no matrix legs`);
  }

  return legs.map((leg: unknown) => {
    if (!isRecord(leg) || typeof leg.python !== "string") {
      throw new Error(`a leg of job ${PYTHON_JOB} names no Python release as text`);
    }

    return leg.python;
  });
}

describe("the oldest Python the package supports", () => {
  const floor = stated(join(CRATE, "pyproject.toml"), /^requires-python = ">=(3\.\d+)"$/gmu);

  it("is the one the wheels' stable ABI serves from", () => {
    const abi = stated(join(CRATE, "Cargo.toml"), /"abi3-py3(\d+)"/gu);
    expect(Number(abi)).toBe(minorOf(floor));
  });

  it("is the oldest one CI tests", () => {
    expect(Math.min(...testedPythons().map(minorOf))).toBe(minorOf(floor));
  });

  it("is tested with the tools every other release is, from the one group that pins them", () => {
    const installs = stepsOf(PYTHON_JOB).flatMap(({ run }) =>
      typeof run === "string" && run.includes("--group") ? [run] : [],
    );
    expect(installs).toEqual(["uv pip install --python .venv --group dev"]);
    expect(stated(join(CRATE, "pyproject.toml"), /"pytest==([^"]+)"/gu)).not.toBe("");
  });

  it("is the one the READMEs state", () => {
    expect(stated("README.md", /^\| Python \(`motes`\) +\| (3\.\d+) or later/gmu)).toBe(floor);
    expect(stated(join(CRATE, "README.md"), /serves Python (3\.\d+) and later/gu)).toBe(floor);
  });
});
