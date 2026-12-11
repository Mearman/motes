import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  allBlocks,
  blockDefinitions,
  parseToCst,
  SYNTAX_KIND_NAMES,
  toBlockModel,
} from "../src/blocks/index.ts";
import type { Block, CstNode } from "../src/blocks/index.ts";
import { BLOCK_CHECKS, REAL_KIT, roundTripFailures } from "./support/block-checks.ts";
import { corpus, CORPUS_TIMEOUT_MS, readFixture, SINKS } from "./support/corpus.ts";

function kindsOfTree(node: CstNode, into: Set<string>): Set<string> {
  into.add(node.kind);
  if (node.type === "branch") {
    for (const child of node.children) {
      kindsOfTree(child, into);
    }
  }

  return into;
}

/** Every kind a block tree shows: its blocks, its tokens, and the lists it draws as inputs. */
function kindsOfBlocks(root: Block): Set<string> {
  const kinds = new Set<string>(["SyntaxList"]);
  for (const block of allBlocks(root)) {
    kinds.add(block.kind);
    for (const slot of block.slots) {
      if (slot.type === "token") {
        kinds.add(slot.kind);
      } else if (slot.type === "list") {
        for (const token of slot.gaps.flat()) {
          kinds.add(token.kind);
        }
      }
    }
  }

  return kinds;
}

describe("block model", () => {
  it(
    "prints every file of the corpus back exactly",
    () => {
      const sources = [
        ...SINKS.map((name) => [name, readFixture(name)] as const),
        ...corpus().map((path) => [path, readFileSync(path, "utf8")] as const),
      ];
      expect(roundTripFailures(REAL_KIT, sources)).toEqual([]);
    },
    CORPUS_TIMEOUT_MS,
  );

  it("prints comments, odd whitespace and broken code back exactly", () => {
    const sources = [
      "",
      "\n",
      "﻿let a = 1;",
      "a /* c */ = // d\n 1;\t\r\n",
      "#!/usr/bin/env node\nx;",
      "function ( { class = ;;; <<< ",
      "if (a) { b(); } // end\n// tail\n",
      "class C {\n  m() {} // trailing\n}\n",
    ].map((source) => ["model.ts", source] as const);
    expect(roundTripFailures(REAL_KIT, sources)).toEqual([]);
  });

  it(
    "keeps every syntax kind of the corpus as a block, a token or a list",
    () => {
      const missing = new Set<string>();
      const trees = [
        ...SINKS.map((name) => parseToCst(readFixture(name), name)),
        ...corpus().map((path) => parseToCst(readFileSync(path, "utf8"), path)),
      ];
      for (const tree of trees) {
        const shown = kindsOfBlocks(toBlockModel(tree).root);
        for (const kind of kindsOfTree(tree, new Set())) {
          if (!shown.has(kind)) {
            missing.add(kind);
          }
        }
      }
      expect([...missing]).toEqual([]);
    },
    CORPUS_TIMEOUT_MS,
  );

  it("defines a block type for every syntax kind", () => {
    expect(blockDefinitions().map((definition) => definition.kind)).toEqual(SYNTAX_KIND_NAMES);
  });

  it("gives its definitions as plain data", () => {
    const definitions = blockDefinitions();
    expect(JSON.parse(JSON.stringify(definitions))).toEqual(definitions);
  });

  it("refuses a tree whose root is a token", () => {
    expect(() =>
      toBlockModel({ kind: "Identifier", leading: "", text: "a", type: "token" }),
    ).toThrow(Error);
  });

  for (const check of BLOCK_CHECKS) {
    it(`passes the ${check.name} check`, () => {
      expect(check.run(REAL_KIT)).toEqual([]);
    });
  }
});
