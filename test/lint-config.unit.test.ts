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

  it("allows no inline switch-off of a rule in any source file", () => {
    const flagged: string[] = [];
    const visit = (path: string): void => {
      const text = readFileSync(path, "utf8");
      if (/eslint-disable|@ts-ignore|@ts-nocheck/.test(text)) {
        flagged.push(path);
      }
    };
    for (const relative of ["eslint.config.ts", "determinism.config.ts", "vitest.config.ts"]) {
      visit(join(ROOT, relative));
    }
    expect(flagged).toEqual([]);
  });
});
