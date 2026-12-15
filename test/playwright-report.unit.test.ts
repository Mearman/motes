import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { skippedTests } from "../scripts/playwright-skipped.ts";

const ROOT = join(import.meta.dirname, "..");
const REPORTS = join(import.meta.dirname, "fixtures", "playwright-json");
const CHECK = join(ROOT, "scripts", "assert-no-skipped-tests.ts");

/**
 * Reads a fixture report.
 * @param name - The fixture's file name.
 * @returns The parsed report.
 */
function report(name: string): unknown {
  return JSON.parse(readFileSync(join(REPORTS, name), "utf8"));
}

describe("the Playwright report check", () => {
  it("finds no skipped test in a report of passing tests", () => {
    expect(skippedTests(report("passed.json"))).toEqual([]);
  });

  it("names each test a report shows as skipped", () => {
    expect(skippedTests(report("skipped.json"))).toEqual([
      "address.e2e.spec.ts: an address reproduces a world [webkit]",
    ]);
  });

  it("exits 0 for a report with no skipped test and 1 for one with a skipped test", () => {
    const run = (name: string): number | null =>
      spawnSync("node", [CHECK, join(REPORTS, name)], { cwd: ROOT, encoding: "utf8" }).status;
    expect(run("passed.json")).toBe(0);
    expect(run("skipped.json")).toBe(1);
  });

  it("fails on a report it cannot read, never reading it as nothing skipped", () => {
    const run = spawnSync("node", [CHECK, join(REPORTS, "absent.json")], {
      cwd: ROOT,
      encoding: "utf8",
    });
    expect(run.status).not.toBe(0);
  });
});
