import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BLOCK_KINDS, VALIDATION_RULES } from "../src/document/index.ts";
import * as document from "../src/document/index.ts";

const PAGE = readFileSync(join(import.meta.dirname, "..", "docs", "document.md"), "utf8");

describe("the document page", () => {
  it("names every kind of block", () => {
    for (const { kind } of BLOCK_KINDS) {
      expect(PAGE, `the kind ${kind}`).toContain(`\`${kind}\``);
    }
  });

  it("names every rule of the validator", () => {
    for (const rule of Object.keys(VALIDATION_RULES)) {
      expect(PAGE, `the rule ${rule}`).toContain(`\`${rule}\``);
    }
  });

  it("names every function and constant the entry exports", () => {
    for (const name of Object.keys(document)) {
      expect(PAGE, `the export ${name}`).toContain(name);
    }
  });
});
