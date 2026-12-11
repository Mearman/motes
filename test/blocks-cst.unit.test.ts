import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  categoryOf,
  parseToCst,
  printCst,
  SYNTAX_KIND_NAMES,
  syntaxErrorsOf,
} from "../src/blocks/index.ts";
import type { CstNode } from "../src/blocks/index.ts";
import { corpus, CORPUS_TIMEOUT_MS, readFixture, SINKS } from "./support/corpus.ts";

function kindsIn(node: CstNode, into: Set<string>): void {
  into.add(node.kind);
  if (node.type === "branch") {
    for (const child of node.children) {
      kindsIn(child, into);
    }
  }
}

describe("syntax kinds", () => {
  it("lists each kind once and gives each a category", () => {
    expect(new Set(SYNTAX_KIND_NAMES).size).toBe(SYNTAX_KIND_NAMES.length);
    for (const name of SYNTAX_KIND_NAMES) {
      expect(categoryOf(name)).toBeTypeOf("string");
    }
    expect(SYNTAX_KIND_NAMES).toContain("ClassDeclaration");
    expect(SYNTAX_KIND_NAMES).not.toContain("FirstStatement");
  });

  it("rejects a name that is not a syntax kind", () => {
    expect(() => categoryOf("NotAKind")).toThrow(RangeError);
  });
});

describe("lossless round trip", () => {
  it("reproduces the kitchen-sink program of every syntax family exactly", () => {
    for (const name of SINKS) {
      const source = readFixture(name);
      expect(printCst(parseToCst(source, name))).toBe(source);
    }
  });

  it(
    "reproduces every file of the corpus exactly",
    () => {
      const failures: string[] = [];
      let files = 0;
      for (const path of corpus()) {
        const source = readFileSync(path, "utf8");
        files += 1;
        try {
          if (printCst(parseToCst(source, path)) !== source) {
            failures.push(path);
          }
        } catch (error) {
          failures.push(`${path}: ${String(error)}`);
        }
      }
      expect(files).toBeGreaterThan(1);
      expect(failures).toEqual([]);
    },
    CORPUS_TIMEOUT_MS,
  );

  it("keeps comments, odd whitespace and a byte-order mark where they were", () => {
    for (const source of [
      "",
      "\n",
      "﻿let a = 1;",
      "a /* c */ = // d\n 1;\t\r\n",
      "#!/usr/bin/env node\nx;",
    ]) {
      expect(printCst(parseToCst(source))).toBe(source);
    }
  });

  it("represents even code that does not parse", () => {
    const source = "function ( { class = ;;; <<< ";
    expect(printCst(parseToCst(source))).toBe(source);
  });
});

describe("coverage of the syntax kinds", () => {
  it(
    "gives every kind the parser can produce a place in the tree",
    () => {
      const seen = new Set<string>();
      for (const name of SINKS) {
        kindsIn(parseToCst(readFixture(name), name), seen);
      }
      for (const path of corpus()) {
        kindsIn(parseToCst(readFileSync(path, "utf8"), path), seen);
      }
      for (const kind of seen) {
        expect(SYNTAX_KIND_NAMES).toContain(kind);
      }
      // Kinds that never occur as tree nodes: JSDoc nodes and trivia (kept inside leading text), compiler-internal kinds, and distinctions only the compiler's own parser or scanner state makes (the tree is built from re-scanned tokens, which see `</` as `<` then `/`, a backtick as part of a template, a lone `#`, `global` and `package` as identifiers, whitespace-only JSX text as plain JSX text, and the assertion container of an import type as its parts).
      const SCANNER_ONLY = [
        "BacktickToken",
        "GlobalKeyword",
        "HashToken",
        "ImportTypeAssertionContainer",
        "JSDocCommentTextToken",
        "JsxTextAllWhiteSpaces",
        "LessThanSlashToken",
        "NonTextFileMarkerTrivia",
        "PackageKeyword",
      ];
      const exempt = new Set(["jsdoc", "marker", "trivia"]);
      const unobserved = SYNTAX_KIND_NAMES.filter(
        (name) => !seen.has(name) && !exempt.has(categoryOf(name)) && !SCANNER_ONLY.includes(name),
      );
      expect(unobserved).toEqual([]);
    },
    CORPUS_TIMEOUT_MS,
  );
});

describe("syntax errors", () => {
  it("finds where a program does not parse, with the span", () => {
    const errors = syntaxErrorsOf("const = 1;\nlet fine = 2;\n");
    expect(errors[0]).toMatchObject({ severity: "error", start: "const ".length, syntactic: true });
    expect(errors.every((error) => error.start < "const = 1;".length)).toBe(true);
  });

  it("finds none in a program that parses, in either dialect", () => {
    expect(syntaxErrorsOf("let a = <T,>(b: T) => b;\n")).toEqual([]);
    expect(syntaxErrorsOf("const view = <div>{1}</div>;\n", "view.tsx")).toEqual([]);
  });
});
