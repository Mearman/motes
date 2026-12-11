import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import {
  allBlocks,
  blockDefinitions,
  hueOf,
  languageFor,
  languages,
  toBlockModel,
  typescriptLanguage,
} from "../src/blocks/index.ts";
import type { Block, CstNode, Language } from "../src/blocks/index.ts";
import { BLOCK_CHECKS, REAL_KIT, roundTripFailures } from "./support/block-checks.ts";
import { corpus, CORPUS_TIMEOUT_MS, readFixture, SINKS } from "./support/corpus.ts";
import { loadLanguages } from "./support/languages.ts";
import { PYTHON_FIXTURES, PYTHON_MODELS, pythonSourcesIn } from "./support/python-cases.ts";

beforeAll(loadLanguages);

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
function kindsOfBlocks(language: Language, root: Block): Set<string> {
  const kinds = new Set<string>([language.syntax.listKind]);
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

/** The fixtures and corpus files a language reads, as pairs of a name and the text. */
function sourcesOf(language: Language): readonly (readonly [string, string])[] {
  return [
    ...SINKS.map((name) => [name, readFixture(name)] as const),
    ...corpus().map((path) => [path, readFileSync(path, "utf8")] as const),
    ...pythonSourcesIn(PYTHON_FIXTURES),
    ...pythonSourcesIn(PYTHON_MODELS),
  ].filter(([name]) => languageFor(name) === language);
}

describe.each(languages.map((language) => [language.title, language] as const))(
  "the block model of %s",
  (_, language) => {
    const kit = { ...REAL_KIT, language };

    it(
      "prints every file of the corpus back exactly",
      () => {
        const sources = sourcesOf(language);
        expect(sources.length).toBeGreaterThan(1);
        expect(roundTripFailures(kit, sources)).toEqual([]);
      },
      CORPUS_TIMEOUT_MS,
    );

    it(
      "keeps every syntax kind of the corpus as a block, a token or a list",
      () => {
        const missing = new Set<string>();
        for (const [name, source] of sourcesOf(language)) {
          const tree = language.parse(source, name);
          const shown = kindsOfBlocks(language, toBlockModel(language, tree).root);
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

    it("defines a block type for every syntax kind, coloured by its category", () => {
      const definitions = blockDefinitions(language);
      expect(definitions.map((definition) => definition.kind)).toEqual(language.kindNames);
      for (const definition of definitions) {
        expect(definition.colour).toBe(hueOf(language, definition.kind));
        expect(definition.type.startsWith(`${language.id}_`)).toBe(true);
      }
    });

    it("gives its definitions as plain data", () => {
      const definitions = blockDefinitions(language);
      expect(JSON.parse(JSON.stringify(definitions))).toEqual(definitions);
    });

    it("refuses a tree whose root is a token", () => {
      expect(() =>
        toBlockModel(language, { kind: "Identifier", leading: "", text: "a", type: "token" }),
      ).toThrow(Error);
    });

    it("is the language of the files it reads", () => {
      for (const extension of language.extensions) {
        expect(languageFor(`model${extension}`)).toBe(language);
      }
    });
  },
);

describe("the block model of TypeScript", () => {
  it("prints comments, odd whitespace and broken code back exactly", () => {
    const sources = [
      "",
      "\n",
      "﻿let a = 1;",
      "a /* c */ = // d\n 1;\t\r\n",
      "#!/usr/bin/env node\nx;",
      "function ( { class = ;;; <<< ",
      "const = 1;\nrun(\n",
      "f(,);\n[, , a];\n",
      "if (a) { b(); } // end\n// tail\n",
      "class C {\n  m() {} // trailing\n}\n",
    ].map((source) => ["model.ts", source] as const);
    expect(roundTripFailures(REAL_KIT, sources)).toEqual([]);
  });

  it("reads no file of another language", () => {
    expect(languageFor("model.py")).not.toBe(typescriptLanguage);
    expect(REAL_KIT.language).toBe(typescriptLanguage);
  });

  for (const check of BLOCK_CHECKS) {
    it(`passes the ${check.name} check`, () => {
      expect(check.run(REAL_KIT)).toEqual([]);
    });
  }
});
