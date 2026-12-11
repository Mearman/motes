import path from "node:path";
import { describe, expect, it } from "vitest";
import { isRecord } from "../src/search/internal.ts";
import { failingChecks, REAL_KIT } from "./support/block-checks.ts";
import type { BlockKit } from "./support/block-checks.ts";
import { loadMutant } from "./support/mutate.ts";
import type { Mutation } from "./support/mutate.ts";

const BLOCKS = path.resolve(import.meta.dirname, "../src/blocks");

/** A deliberate breakage of one module of the block model, and the checks that must catch it. */
interface BlockMutation extends Mutation {
  readonly file: "block-model.ts" | "definitions.ts" | "format.ts";
  readonly caughtBy: readonly string[];
}

function isKitPart(loaded: unknown): loaded is Partial<BlockKit> {
  return (
    isRecord(loaded) &&
    Object.values(loaded).some((value) => typeof value === "function") &&
    (typeof loaded.toBlockModel === "function" ||
      typeof loaded.blockDefinitions === "function" ||
      typeof loaded.spaceBetween === "function")
  );
}

const MUTATIONS: readonly BlockMutation[] = [
  {
    caughtBy: ["round trip", "edits", "canonical templates"],
    file: "block-model.ts",
    from: "children.push(this.printClosingToken(slot, previous, inner));",
    name: "a token is dropped",
    to: "this.printClosingToken(slot, previous, inner);",
  },
  {
    caughtBy: ["round trip", "edits"],
    file: "block-model.ts",
    from: 'return { display, kind: token.kind, leading: token.leading, text: token.text, type: "token" };',
    name: "trivia is dropped",
    to: 'return { display, kind: token.kind, leading: "", text: token.text, type: "token" };',
  },
  {
    caughtBy: ["argument order"],
    file: "definitions.ts",
    from: "return block.slots.flatMap(argumentsOfSlot);",
    name: "the fields of a block are shown out of order",
    to: "return block.slots.flatMap(argumentsOfSlot).toReversed();",
  },
  {
    caughtBy: ["round trip", "edits"],
    file: "block-model.ts",
    from: "slot.items.forEach((item, index) => {",
    name: "a statement list is printed reordered",
    to: "slot.items.toReversed().forEach((item, index) => {",
  },
  {
    caughtBy: ["definitions"],
    file: "definitions.ts",
    from: "const definitions = language.kindNames.map((kind) => definitionOf(language, kind));",
    name: "the generic definition is missing",
    to: "const definitions = language.kindNames.filter((kind) => layoutIn(language, kind) !== undefined).map((kind) => definitionOf(language, kind));",
  },
  {
    caughtBy: ["edits"],
    file: "block-model.ts",
    from: 'return flat ? "" : owner + unit;',
    name: "the indentation printer is off",
    to: 'return flat ? "" : owner;',
  },
  {
    caughtBy: ["spacing"],
    file: "format.ts",
    from: '  return " ";\n}',
    name: "the canonical printer leaves no space between tokens",
    to: '  return "";\n}',
  },
];

describe("mutations of the block model", () => {
  it("passes every check unbroken", () => {
    expect(failingChecks(REAL_KIT)).toEqual([]);
  });

  for (const mutation of MUTATIONS) {
    it(`catches the breakage: ${mutation.name}`, async () => {
      const mutant = await loadMutant(path.join(BLOCKS, mutation.file), mutation, isKitPart);
      const caught = failingChecks({ ...REAL_KIT, ...mutant });
      for (const check of mutation.caughtBy) {
        expect(caught).toContain(check);
      }
    });
  }
});
