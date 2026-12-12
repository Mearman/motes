import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SYNTAX_KIND_NAMES } from "../../src/blocks/index.ts";
import type { BlockModel } from "../../src/blocks/index.ts";
import type { BlockKit, LanguageCases } from "./block-checks.ts";
import {
  bodyOf,
  itemAt,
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
import { readFixture, SINKS } from "./corpus.ts";

const ROOT = join(import.meta.dirname, "..", "..");
/** Real files of the repository that a quick check round-trips besides the fixtures. */
const QUICK_FILES = [
  "examples/typescript/life.ts",
  "src/blocks/block-model.ts",
  "test/support/mutate.ts",
];

const EDITS: readonly EditCase[] = [
  {
    edit: (model: BlockModel): BlockModel => {
      const [statement] = statements(model);
      const list = listOf(valueOf(itemAt(statements(model), 0), 0));
      const declaration = itemAt(list.items, 0);
      const name = declaration.slots[0];
      if (statement === undefined || name?.type !== "token") {
        throw new Error("no declaration");
      }
      const renamedDeclaration = replaceSlot(declaration, name, { ...name, text: "total" });
      const statementList = valueOf(statement, 0);

      return withStatements(model, [
        replaceSlot(statement, statement.slots[0] ?? name, {
          block: replaceSlot(statementList, list, { ...list, items: [renamedDeclaration] }),
          type: "value",
        }),
      ]);
    },
    expected: "const total = 1; // keep\n",
    name: "renames a variable in a field",
    source: "const count = 1; // keep\n",
  },
  {
    edit: (model: BlockModel): BlockModel => {
      const [first, second, third] = statements(model);
      if (first === undefined || second === undefined || third === undefined) {
        throw new Error("three statements expected");
      }

      return withStatements(model, [second, first, third]);
    },
    expected: "b();\na(); // after a\n/* c */ c();\n",
    name: "swaps two statements, keeping each one's comments",
    source: "a(); // after a\nb();\n/* c */ c();\n",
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
    expected: "function f() {\n  a();\n  // moved\n  if (x) {\n    b();\n  }\n}\n",
    name: "moves a statement into a function body, indenting it by its new depth",
    source: "function f() {\n  a();\n}\n// moved\nif (x) {\n  b();\n}\n",
  },
  {
    edit: (model: BlockModel, kit: BlockKit): BlockModel => {
      const [fn] = statements(model);
      if (fn === undefined) {
        throw new Error("a function expected");
      }
      const body = bodyOf(fn);
      const added = kit.blockFromSource(
        kit.language,
        "if (condition) {\n  run();\n}",
        "IfStatement",
      );

      return withStatements(model, [withBody(fn, withItems(body, [...listOf(body).items, added]))]);
    },
    expected: "function f() {\n\ta();\n\tif (condition) {\n\t\trun();\n\t}\n}\n",
    name: "inserts a palette block, indented by nesting with the source's own tab",
    source: "function f() {\n\ta();\n}\n",
  },
  {
    edit: (model: BlockModel, kit: BlockKit): BlockModel => {
      const [cls] = statements(model);
      if (cls === undefined) {
        throw new Error("a class expected");
      }
      const member = kit.blockFromSource(
        kit.language,
        "class C { size = 1; }",
        "PropertyDeclaration",
      );

      return withStatements(model, [withItems(cls, [member])]);
    },
    expected: "class C {\n  size = 1;\n}\n",
    name: "fills an empty class with a member",
    source: "class C {}\n",
  },
  {
    edit: (model: BlockModel, kit: BlockKit): BlockModel => {
      const [first] = statements(model);
      if (first === undefined) {
        throw new Error("a statement expected");
      }

      return withStatements(model, [
        kit.blockFromSource(kit.language, "const seed = 1;", "VariableStatement"),
        first,
      ]);
    },
    expected: "const seed = 1;\nrun();\n",
    name: "puts a new first statement on its own line",
    source: "run();\n",
  },
  {
    edit: (model: BlockModel, kit: BlockKit): BlockModel => {
      const [statement] = statements(model);
      if (statement === undefined) {
        throw new Error("a call expected");
      }
      const call = valueOf(statement, 0);
      const argument = kit.blockFromSource(kit.language, "x;", "Identifier");

      return withStatements(model, [
        replaceSlot(statement, statement.slots[0] ?? listOf(call), {
          block: withItems(call, [...listOf(call).items, argument, renamed(argument, "y")]),
          type: "value",
        }),
      ]);
    },
    expected: "f(a, x, y);\n",
    name: "adds arguments to a call with separators",
    source: "f(a);\n",
  },
  {
    edit: (model: BlockModel): BlockModel => {
      const [statement] = statements(model);
      if (statement === undefined) {
        throw new Error("a call expected");
      }
      const call = valueOf(statement, 0);
      const [a, b] = listOf(call).items;
      if (a === undefined || b === undefined) {
        throw new Error("two arguments expected");
      }

      return withStatements(model, [
        replaceSlot(statement, statement.slots[0] ?? listOf(call), {
          block: withItems(call, [b, a]),
          type: "value",
        }),
      ]);
    },
    expected: "f(b, a);\n",
    name: "reorders arguments, spacing each where it now stands",
    source: "f(a, b);\n",
  },
  {
    edit: (model: BlockModel): BlockModel => {
      const [first, second] = statements(model);
      if (first === undefined || second === undefined) {
        throw new Error("two statements expected");
      }

      return withStatements(model, [first, { ...second, comment: "the second\nstep" }]);
    },
    expected: "a();\n\n// the second\n// step\nb();\n",
    name: "writes a comment made on a block as line comments",
    source: "a();\n\nb();\n",
  },
  {
    edit: (model: BlockModel): BlockModel =>
      renameStatementValues(model, "ExpressionStatement", "fixed"),
    expected: "function ( { class = ;;; <<< ",
    name: "edits broken code without losing it",
    source: "function ( { class = ;;; <<< ",
  },
];

/** The cases of TypeScript. */
export const TYPESCRIPT_CASES: LanguageCases = {
  edits: EDITS,
  fileName: "model.ts",
  grammarKinds: () => SYNTAX_KIND_NAMES,
  order: {
    expected: ["if", "input_value", "input_value", "else", "input_value"],
    kind: "IfStatement",
    source: "if (ready) { go(); } else { wait(); }",
  },
  quickSources: () => [
    ...SINKS.map((name) => [name, readFixture(name)] as const),
    ...QUICK_FILES.map((path) => [path, readFileSync(join(ROOT, path), "utf8")] as const),
  ],
  spacing: [
    ["Identifier", "a", "PlusToken", "+", "BinaryExpression", " "],
    ["Identifier", "f", "OpenParenToken", "(", "CallExpression", ""],
    ["Identifier", "a", "CommaToken", ",", "SyntaxList", ""],
    ["CommaToken", ",", "Identifier", "b", "SyntaxList", " "],
    ["Identifier", "a", "DotToken", ".", "PropertyAccessExpression", ""],
    ["ConstKeyword", "const", "Identifier", "x", "VariableDeclarationList", " "],
    ["MinusToken", "-", "MinusToken", "-", "PrefixUnaryExpression", " "],
    ["OpenBraceToken", "{", "CloseBraceToken", "}", "Block", ""],
    ["Identifier", "a", "ColonToken", ":", "PropertyAssignment", ""],
  ],
  syntaxErrors: [
    { source: "const = 1;\nlet fine = 2;\n", starts: ["const ".length, "const = ".length] },
    { source: "let a = <T,>(b: T) => b;\n", starts: [] },
  ],
};
