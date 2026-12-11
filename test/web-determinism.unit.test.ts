import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { APPROXIMATED_MATH_MEMBERS } from "../determinism.config.ts";

const WEB = join(import.meta.dirname, "..", "src", "web");

/** The source of each module, with comments removed so a rule named in an explanation does not count. */
function sources(): readonly (readonly [string, string])[] {
  return readdirSync(WEB)
    .filter((name) => name.endsWith(".ts"))
    .map((name): [string, string] => [
      name,
      readFileSync(join(WEB, name), "utf8")
        .replaceAll(/\/\*[\s\S]*?\*\//g, "")
        .replaceAll(/^\s*\/\/.*$/gm, ""),
    ]);
}

/** The lint rule for determinism covers the core, the search and the models; this holds the web modules, which draw the same worlds in every engine, to it. */
describe("the web modules are deterministic", () => {
  for (const [name, code] of sources()) {
    it(`${name} uses no clock, no unseeded random and no approximated function`, () => {
      expect(code).not.toMatch(/Math\.random|\bDate\b|performance\.now/);
      expect(code).not.toMatch(/\*\*/);
      for (const member of APPROXIMATED_MATH_MEMBERS) {
        expect(code).not.toMatch(new RegExp(`Math\\.${member}\\b`));
      }
    });
  }
});
