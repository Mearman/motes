import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { beforeAll, describe, expect, it } from "vitest";
import { printCst, pythonLanguage } from "../src/blocks/index.ts";
import type { CstNode } from "../src/blocks/index.ts";
import { kindNameOf } from "../src/blocks/python-kinds.ts";
import { pythonParser } from "../src/blocks/python-parser.ts";
import { loadLanguages } from "./support/languages.ts";
import { PYTHON_FIXTURES, PYTHON_MODELS, pythonSourcesIn } from "./support/python-cases.ts";

beforeAll(loadLanguages);

/** A node kind of the grammar's published node-type table. */
interface NodeType {
  readonly type: string;
  readonly named: boolean;
  /** Present on a supertype, an abstract kind no node has. */
  readonly subtypes?: unknown;
}

function isNodeType(value: unknown): value is NodeType {
  return (
    typeof value === "object" &&
    value !== null &&
    "type" in value &&
    typeof value.type === "string" &&
    "named" in value &&
    typeof value.named === "boolean"
  );
}

/** The grammar package's own table of node types, which the parse table must agree with. */
function publishedNodeTypes(): readonly NodeType[] {
  const path = createRequire(import.meta.url).resolve("tree-sitter-python/src/node-types.json");
  const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
  if (!Array.isArray(parsed)) {
    throw new TypeError("node-types.json is not a list");
  }

  return parsed.filter(isNodeType);
}

function kindsIn(node: CstNode, into: Set<string>): Set<string> {
  into.add(node.kind);
  if (node.type === "branch") {
    for (const child of node.children) {
      kindsIn(child, into);
    }
  }

  return into;
}

function corpus(): readonly (readonly [string, string])[] {
  return [...pythonSourcesIn(PYTHON_FIXTURES), ...pythonSourcesIn(PYTHON_MODELS)];
}

describe("the Python syntax kinds", () => {
  it("lists every kind of the grammar's parse table once, each with a category", () => {
    const kinds = pythonLanguage.kindNames;
    expect(new Set(kinds).size).toBe(kinds.length);
    for (const kind of pythonParser().kinds.map(kindNameOf)) {
      expect(kinds).toContain(kind);
    }
    for (const kind of kinds) {
      expect(pythonLanguage.categoryOf(kind)).toBeTypeOf("string");
    }
    expect(pythonLanguage.tokenText("'if'")).toBe("if");
    expect(pythonLanguage.tokenText("if_statement")).toBeUndefined();
  });

  it("agrees with the grammar's published node types", () => {
    const kinds = new Set(pythonLanguage.kindNames);
    const missing = publishedNodeTypes()
      .filter((type) => type.subtypes === undefined)
      .map((type) => kindNameOf(type))
      .filter((kind) => !kinds.has(kind));
    expect(missing).toEqual([]);
  });

  it("keeps the type keyword apart from the type node", () => {
    expect(pythonLanguage.categoryOf("'type'")).toBe("keyword");
    expect(pythonLanguage.categoryOf("type")).toBe("type");
  });

  it("rejects a name that is not a kind", () => {
    expect(() => pythonLanguage.categoryOf("NotAKind")).toThrow(RangeError);
  });

  it("gives every kind of the grammar a place in the trees of the corpus", () => {
    const seen = new Set<string>();
    for (const [name, source] of corpus()) {
      kindsIn(pythonLanguage.parse(source, name), seen);
    }
    for (const kind of seen) {
      expect(pythonLanguage.kindNames).toContain(kind);
    }
    // Kinds that never stand as nodes of the tree: comments and line continuations are trivia; escapes are part of the one token that holds a string's text, so the text is one field; and the backslash is a token only inside the grammar's escape rule.
    const NEVER_NODES = new Set([
      "'\\'",
      "comment",
      "escape_interpolation",
      "escape_sequence",
      "line_continuation",
    ]);
    expect(
      pythonLanguage.kindNames.filter((kind) => !seen.has(kind) && !NEVER_NODES.has(kind)),
    ).toEqual([]);
  });
});

describe("the lossless Python tree", () => {
  it("reproduces every file of the corpus exactly", () => {
    const sources = corpus();
    expect(sources.length).toBeGreaterThan(1);
    for (const [name, source] of sources) {
      expect(printCst(pythonLanguage.parse(source, name))).toBe(source);
    }
  });

  it("keeps a byte-order mark, line endings, tabs, form feeds, continuations and comments", () => {
    for (const source of [
      "",
      "\n",
      "﻿x = 1\n",
      "a = 1\r\nif a:\r\n    b()\r\n",
      "if a:\n\tb()\n\f\ndef f():\n    pass",
      "x = (1 +\n     2) \\\n + 3\n",
      "x = 'é😀'  # 😀\n",
      "if a:\n    b()\n    # the end of the body\nc()\n",
      "def f():\n    if a:\n        return 1\n# dedented comment\n\n\nx = f()",
      "s = f'{x!r:>{width}} {y=}'\n",
      "t = '''\n  kept\n'''  # tail",
    ]) {
      expect(printCst(pythonLanguage.parse(source, "model.py"))).toBe(source);
    }
  });

  it("represents even code that does not parse", () => {
    const source = "def ( class = ;;; <<< $ \n";
    expect(printCst(pythonLanguage.parse(source, "model.py"))).toBe(source);
  });

  it("puts a body's statements in a list after its colon", () => {
    const tree = pythonLanguage.parse("if a:\n    b()\n", "model.py");
    const shape = JSON.stringify(tree, (key, value: unknown) =>
      key === "leading" || key === "text" ? undefined : value,
    );
    expect(shape).toContain('{"children":[{"kind":"\':\'","type":"token"},{"children"');
    expect(shape).toContain('"kind":"block"');
    expect(shape).toContain('"kind":"SyntaxList"');
  });
});

describe("Python syntax errors", () => {
  it("finds none in the grammar's kitchen sink or the models", () => {
    for (const [name, source] of corpus()) {
      if (!/broken|legacy|lenient/.test(name)) {
        expect(pythonLanguage.syntaxErrors(source, name)).toEqual([]);
      }
    }
  });

  it("flags Python 2 code the grammar still accepts", () => {
    const legacy = readFileSync(`${PYTHON_FIXTURES}/legacy.py`, "utf8");
    const messages = pythonLanguage.syntaxErrors(legacy, "legacy.py").map((error) => error.message);
    // Two print statements, the redirection of the second, the exec statement and the <> operator.
    const PYTHON_2_CONSTRUCTS = 5;
    expect(messages).toHaveLength(PYTHON_2_CONSTRUCTS);
    expect(messages.every((message) => message.startsWith("Python 3 has no"))).toBe(true);
  });

  it("flags broken code and bad indentation, with the span", () => {
    const broken = readFileSync(`${PYTHON_FIXTURES}/broken.py`, "utf8");
    const errors = pythonLanguage.syntaxErrors(broken, "broken.py");
    expect(errors.length).toBeGreaterThan(2);
    expect(errors.every((error) => error.severity === "error" && error.syntactic)).toBe(true);
    expect(errors.map((error) => error.start)).toEqual(
      errors.map((error) => error.start).toSorted((left, right) => left - right),
    );
  });
});
