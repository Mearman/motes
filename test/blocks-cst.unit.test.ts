import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { categoryOf, parseToCst, printCst, SYNTAX_KIND_NAMES } from "../src/blocks/index.ts";
import type { CstNode } from "../src/blocks/index.ts";

const ROOT = join(import.meta.dirname, "..");
/** The fixtures that between them use every kind of syntax, kept as plain text because they are deliberately unusual or broken source, each named for the dialect it is parsed as: TypeScript (which allows type assertions with angle brackets) and TSX (which uses the same brackets for elements) cannot share a file. */
const SINKS = ["kitchen-sink.ts", "kitchen-sink.tsx", "broken.ts"];
const FIXTURES = join(ROOT, "test", "fixtures");
/** The most files taken from each dependency directory, to keep the corpus a fixed, bounded sample. */
const NODE_TYPES_SAMPLE = 12;
const VITEST_DIST_SAMPLE = 8;
const ESLINT_RULES_SAMPLE = 12;
/** Parsing the whole corpus is slow on a loaded machine. */
const CORPUS_TIMEOUT_MS = 120_000;

function readFixture(name: string): string {
  return readFileSync(join(FIXTURES, `${name}.txt`), "utf8");
}
const SOURCE_FILE = /\.(?:ts|tsx|js|mjs|cjs|jsx)$/;

function filesUnder(directory: string, limit: number): string[] {
  const found: string[] = [];
  const visit = (current: string): void => {
    for (const entry of readdirSync(current)) {
      const path = join(current, entry);
      if (entry === "node_modules" || entry === "dist" || entry.startsWith(".")) {
        continue;
      }
      if (statSync(path).isDirectory()) {
        visit(path);
      } else if (SOURCE_FILE.test(entry) && found.length < limit) {
        found.push(path);
      }
    }
  };
  visit(directory);

  return found;
}

/** A corpus of real code: this repository's own sources and tests, the TypeScript library declarations (generics, overloads, interfaces and namespaces at scale), declaration files of dependencies, and plain JavaScript. */
function corpus(): string[] {
  const modules = join(ROOT, "node_modules");

  return [
    ...filesUnder(join(ROOT, "src"), Infinity),
    ...filesUnder(join(ROOT, "test"), Infinity),
    ...filesUnder(join(ROOT, "app", "src"), Infinity),
    join(modules, "typescript", "lib", "lib.es5.d.ts"),
    join(modules, "typescript", "lib", "lib.es2023.array.d.ts"),
    join(modules, "typescript", "lib", "lib.dom.d.ts"),
    ...filesUnder(join(modules, "@types", "node"), NODE_TYPES_SAMPLE),
    ...filesUnder(join(modules, "vitest", "dist"), VITEST_DIST_SAMPLE),
    ...filesUnder(join(modules, "eslint", "lib", "rules"), ESLINT_RULES_SAMPLE),
  ];
}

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
