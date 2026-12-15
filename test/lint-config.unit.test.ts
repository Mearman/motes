import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..");

/** The lint configuration with its comments removed, so a rule named in an explanation does not count. */
function configCode(): string {
  return readFileSync(join(ROOT, "eslint.config.ts"), "utf8")
    .replaceAll(/\/\*[\s\S]*?\*\//g, "")
    .replaceAll(/^\s*\/\/.*$/gm, "");
}

describe("lint configuration", () => {
  it("turns no rule off", () => {
    expect(configCode()).not.toMatch(/["']off["']/);
    expect(configCode()).not.toMatch(/["']@?[\w/-]+["']\s*:\s*0\b/);
  });

  it("hides no file from the linter", () => {
    expect(configCode()).not.toMatch(/\bignores\b/);
    expect(existsSync(join(ROOT, ".eslintignore"))).toBe(false);
    expect(existsSync(join(ROOT, ".prettierignore"))).toBe(false);
  });

  it("is the only lint configuration, so no package lints by looser rules", () => {
    expect(existsSync(join(ROOT, "app", "eslint.config.ts"))).toBe(false);
    expect(existsSync(join(ROOT, "app", ".prettierignore"))).toBe(false);
  });

  it("fails the lint script on a warning, so none is left standing", () => {
    const lint = /^\s*"lint":\s*"([^"]*)"/mu.exec(
      readFileSync(join(ROOT, "package.json"), "utf8"),
    )?.[1];
    expect(lint).toMatch(/\beslint\b[^&|]*--max-warnings(?:=|\s+)0\b/u);
  });
});
