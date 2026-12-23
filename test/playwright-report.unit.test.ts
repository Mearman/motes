import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { listTests } from "../e2e/support/playwright-report.ts";
import { ROOT } from "./support/workflow.ts";

describe("a test listing that fails", () => {
  let fixture = "";

  beforeAll(() => {
    fixture = mkdtempSync(join(tmpdir(), "motes-unlistable-"));
    writeFileSync(join(fixture, "playwright.config.js"), 'module.exports = { testDir: "." };\n');
    writeFileSync(join(fixture, "unloadable.spec.js"), 'require("./absent-module.js");\n');
  });

  afterAll(() => {
    rmSync(fixture, { recursive: true, force: true });
  });

  it("says why a spec file did not load", () => {
    const config = join(fixture, "playwright.config.js");

    expect(() => listTests(ROOT, [`--config=${config}`])).toThrow(
      /Cannot find module '\.\/absent-module\.js'/u,
    );
  });

  it("says why Playwright did not start listing", () => {
    const config = join(fixture, "absent.config.js");

    expect(() => listTests(ROOT, [`--config=${config}`])).toThrow(/absent\.config\.js/u);
  });
});
