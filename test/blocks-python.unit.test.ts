import { beforeAll, describe, expect, it } from "vitest";
import { pythonLanguage } from "../src/blocks/index.ts";
import { BLOCK_CHECKS, PYTHON_KIT } from "./support/block-checks.ts";
import { loadLanguages } from "./support/languages.ts";

beforeAll(loadLanguages);

describe("the block model of Python", () => {
  for (const check of BLOCK_CHECKS) {
    it(`passes the ${check.name} check`, () => {
      expect(check.run(PYTHON_KIT)).toEqual([]);
    });
  }

  it("is the language of .py files", () => {
    expect(PYTHON_KIT.language).toBe(pythonLanguage);
  });
});
