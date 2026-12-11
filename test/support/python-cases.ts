import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { kindNameOf } from "../../src/blocks/python-kinds.ts";
import { pythonParser } from "../../src/blocks/python-parser.ts";
import type { BlockModel } from "../../src/blocks/index.ts";
import type { BlockKit, LanguageCases } from "./block-checks.ts";
import {
  bodyOf,
  listOf,
  renamed,
  renameStatementValues,
  replaceSlot,
  statements,
  valueOf,
  withBody,
  withItems,
  withStatements,
} from "./block-edits.ts";
import type { EditCase } from "./block-edits.ts";

const ROOT = join(import.meta.dirname, "..", "..");
/** The Python fixtures: a program using every construct of the grammar, broken code, and Python 2 code. */
export const PYTHON_FIXTURES = join(ROOT, "test", "fixtures", "python");
/** The Python versions of shipped models, written against the `motes` Python API. */
export const PYTHON_MODELS = join(ROOT, "src", "models", "python");

/**
 * The Python sources of a directory.
 * @param directory - The directory.
 * @returns Pairs of each file's path and its text.
 */
export function pythonSourcesIn(directory: string): readonly (readonly [string, string])[] {
  return readdirSync(directory)
    .filter((name) => name.endsWith(".py"))
    .map((name) => {
      const path = join(directory, name);

      return [path, readFileSync(path, "utf8")] as const;
    });
}

/** Renames the target of the first statement, an assignment. */
function renameTarget(text: string): EditCase["edit"] {
  return (model: BlockModel): BlockModel => {
    const [statement] = statements(model);
    if (statement === undefined) {
      throw new Error("an assignment expected");
    }
    const assignment = valueOf(statement, 0);

    return withStatements(model, [
      replaceSlot(statement, statement.slots[0] ?? listOf(model.root), {
        block: replaceSlot(assignment, assignment.slots[0] ?? listOf(model.root), {
          block: renamed(valueOf(assignment, 0), text),
          type: "value",
        }),
        type: "value",
      }),
    ]);
  };
}

/** Adds a block made from a template to the end of the first statement's body. */
function appendToFirstBody(template: string, kind: string): EditCase["edit"] {
  return (model: BlockModel, kit: BlockKit): BlockModel => {
    const [owner, ...rest] = statements(model);
    if (owner === undefined) {
      throw new Error("a compound statement expected");
    }
    const body = bodyOf(owner);
    const added = kit.blockFromSource(kit.language, template, kind);

    return withStatements(model, [
      withBody(owner, withItems(body, [...listOf(body).items, added])),
      ...rest,
    ]);
  };
}

const EDITS: readonly EditCase[] = [
  {
    edit: renameTarget("total"),
    expected: "total = 1  # keep\n",
    name: "renames a variable in a field",
    source: "count = 1  # keep\n",
  },
  {
    edit: (model: BlockModel): BlockModel => {
      const [first, second, third] = statements(model);
      if (first === undefined || second === undefined || third === undefined) {
        throw new Error("three statements expected");
      }

      return withStatements(model, [second, first, third]);
    },
    expected: "b()\na()  # after a\n# c\nc()\n",
    name: "swaps two statements, keeping each one's comments",
    source: "a()  # after a\nb()\n# c\nc()\n",
  },
  {
    edit: (model: BlockModel): BlockModel => {
      const [fn, moved] = statements(model);
      if (fn === undefined || moved === undefined) {
        throw new Error("two statements expected");
      }
      const body = bodyOf(fn);

      return withStatements(model, [withBody(fn, withItems(body, [...listOf(body).items, moved]))]);
    },
    expected: "def f():\n    a()\n    # moved\n    if x:\n        b()\n",
    name: "moves a statement into a function body, indenting it by its new depth",
    source: "def f():\n    a()\n# moved\nif x:\n    b()\n",
  },
  {
    edit: (model: BlockModel): BlockModel => {
      const [fn, after] = statements(model);
      if (fn === undefined || after === undefined) {
        throw new Error("two statements expected");
      }
      const body = bodyOf(fn);
      const [inner, moved] = listOf(body).items;
      if (inner === undefined || moved === undefined) {
        throw new Error("two statements in the body expected");
      }

      return withStatements(model, [withBody(fn, withItems(body, [inner])), moved, after]);
    },
    expected: "def f():\n    a()\nif x:\n    b()\nc()\n",
    name: "moves a statement out of a body, dedenting it to the margin",
    source: "def f():\n    a()\n    if x:\n        b()\nc()\n",
  },
  {
    edit: appendToFirstBody("if condition:\n    run()", "if_statement"),
    expected: "def f():\n\ta()\n\tif condition:\n\t\trun()\n",
    name: "inserts a palette block, indented by nesting with the source's own tab",
    source: "def f():\n\ta()\n",
  },
  {
    edit: appendToFirstBody("if ready:\n    go()\nelse:\n    wait()", "if_statement"),
    expected: "def f():\n    a()\n    if ready:\n        go()\n    else:\n        wait()\nb()\n",
    name: "inserts an if with an else clause, lining the clause up with its statement",
    source: "def f():\n    a()\nb()\n",
  },
  {
    edit: (model: BlockModel, kit: BlockKit): BlockModel => {
      const [first] = statements(model);
      if (first === undefined) {
        throw new Error("a statement expected");
      }

      return withStatements(model, [
        first,
        kit.blockFromSource(kit.language, "if ready:\n\tgo()", "if_statement"),
      ]);
    },
    expected: "run()\nif ready:\n    go()\n",
    name: "indents a new body by PEP 8's four spaces in a file with no indented line",
    source: "run()\n",
  },
  {
    edit: (model: BlockModel, kit: BlockKit): BlockModel => {
      const [cls] = statements(model);
      if (cls === undefined) {
        throw new Error("a class expected");
      }
      const method = kit.blockFromSource(
        kit.language,
        "def size(self):\n    return 1",
        "function_definition",
      );
      const body = bodyOf(cls);

      return withStatements(model, [withBody(cls, withItems(body, [method]))]);
    },
    expected: "class C:\n    def size(self):\n        return 1\n",
    name: "replaces a class's pass with a method",
    source: "class C:\n    pass\n",
  },
  {
    edit: (model: BlockModel, kit: BlockKit): BlockModel => {
      const [first] = statements(model);
      if (first === undefined) {
        throw new Error("a statement expected");
      }

      return withStatements(model, [
        kit.blockFromSource(kit.language, "seed = 1", "expression_statement"),
        first,
      ]);
    },
    expected: "seed = 1\nrun()\n",
    name: "puts a new first statement on its own line",
    source: "run()\n",
  },
  {
    edit: (model: BlockModel, kit: BlockKit): BlockModel => {
      const [statement] = statements(model);
      if (statement === undefined) {
        throw new Error("a call expected");
      }
      const call = valueOf(statement, 0);
      const argumentList = valueOf(call, 1);
      const argument = kit.blockFromSource(kit.language, "x", "identifier");

      return withStatements(model, [
        replaceSlot(statement, statement.slots[0] ?? listOf(call), {
          block: replaceSlot(call, call.slots[1] ?? listOf(argumentList), {
            block: withItems(argumentList, [
              ...listOf(argumentList).items,
              argument,
              renamed(argument, "y"),
            ]),
            type: "value",
          }),
          type: "value",
        }),
      ]);
    },
    expected: "f(a, x, y)\n",
    name: "adds arguments to a call with separators",
    source: "f(a)\n",
  },
  {
    edit: (model: BlockModel): BlockModel => {
      const [statement] = statements(model);
      if (statement === undefined) {
        throw new Error("a call expected");
      }
      const call = valueOf(statement, 0);
      const argumentList = valueOf(call, 1);
      const [a, b] = listOf(argumentList).items;
      if (a === undefined || b === undefined) {
        throw new Error("two arguments expected");
      }

      return withStatements(model, [
        replaceSlot(statement, statement.slots[0] ?? listOf(call), {
          block: replaceSlot(call, call.slots[1] ?? listOf(argumentList), {
            block: withItems(argumentList, [b, a]),
            type: "value",
          }),
          type: "value",
        }),
      ]);
    },
    expected: "f(b, a)\n",
    name: "reorders arguments, spacing each where it now stands",
    source: "f(a, b)\n",
  },
  {
    edit: (model: BlockModel): BlockModel => {
      const [first, second] = statements(model);
      if (first === undefined || second === undefined) {
        throw new Error("two statements expected");
      }

      return withStatements(model, [first, { ...second, comment: "the second\nstep" }]);
    },
    expected: "a()\n\n# the second\n# step\nb()\n",
    name: "writes a comment made on a block as line comments",
    source: "a()\n\nb()\n",
  },
  {
    edit: (model: BlockModel): BlockModel => {
      const [fn] = statements(model);
      if (fn === undefined) {
        throw new Error("a function expected");
      }
      const body = bodyOf(fn);
      const [first, second] = listOf(body).items;
      if (first === undefined || second === undefined) {
        throw new Error("two statements in the body expected");
      }

      return withStatements(model, [
        withBody(fn, withItems(body, [first, { ...second, comment: "# why" }])),
      ]);
    },
    expected: "def f():\n    a()\n    # why\n    b()\n",
    name: "writes a comment on a nested statement at its depth",
    source: "def f():\n    a()\n    # old\n    b()\n",
  },
  {
    edit: (model: BlockModel): BlockModel =>
      renameStatementValues(model, "expression_statement", "fixed"),
    expected: "def (:\n    class = ;;; <<<\n",
    name: "edits broken code without losing it",
    source: "def (:\n    class = ;;; <<<\n",
  },
];

/** The cases of Python. */
export const PYTHON_CASES: LanguageCases = {
  edits: EDITS,
  fileName: "model.py",
  grammarKinds: () => pythonParser().kinds.map(kindNameOf),
  order: {
    expected: ["if", "input_value", "input_value", "input_value"],
    kind: "if_statement",
    source: "if ready:\n    go()\nelse:\n    wait()\n",
  },
  quickSources: () => [...pythonSourcesIn(PYTHON_FIXTURES), ...pythonSourcesIn(PYTHON_MODELS)],
  spacing: [
    ["identifier", "a", "'+'", "+", "binary_operator", " "],
    ["identifier", "f", "'('", "(", "argument_list", ""],
    ["identifier", "a", "','", ",", "SyntaxList", ""],
    ["','", ",", "identifier", "b", "SyntaxList", " "],
    ["identifier", "a", "'.'", ".", "attribute", ""],
    ["'def'", "def", "identifier", "f", "function_definition", " "],
    ["'-'", "-", "identifier", "x", "unary_operator", ""],
    ["identifier", "key", "'='", "=", "keyword_argument", ""],
    ["'='", "=", "integer", "1", "keyword_argument", ""],
    ["'='", "=", "integer", "1", "assignment", " "],
    ["identifier", "x", "':'", ":", "block", ""],
    ["'**'", "**", "identifier", "kwargs", "dictionary_splat_pattern", ""],
    ["identifier", "pass", "'else'", "else", "else_clause", "\n"],
    ["identifier", "b", "'else'", "else", "conditional_expression", " "],
    ["string_start", 'f"', "'{'", "{", "interpolation", ""],
    ["'('", "(", "string_start", '"', "argument_list", ""],
  ],
  syntaxErrors: [
    { starts: [], source: "def f(a, *b, **c) -> int:\n    return a\n" },
    { starts: ["x = ".length], source: "x = $ 1\n" },
    { starts: ["def f(".length], source: "def f(:\n    pass\n" },
    { starts: ["if x:\n".length], source: "if x:\npass\n" },
    { starts: ["def f():\n    if a:\n    ".length], source: "def f():\n    if a:\n    b()\n" },
    {
      starts: ["def f():\n  if a:\n      b()\n".length + "    ".length],
      source: "def f():\n  if a:\n      b()\n    c()\n",
    },
    { starts: ["  ".length], source: "  x = 1\n" },
    {
      starts: ["if a:\n    b()\n".length + "  ".length],
      source: "if a:\n    b()\n  else:\n    c()\n",
    },
    { starts: [0], source: 'print "python 2"\n' },
    { starts: ["\t".length, "\tif a:\n  ".length], source: "\tif a:\n  b()\n" },
  ],
};
