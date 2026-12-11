import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  argumentsOf,
  blockDefinitions,
  blockFromSource,
  fromBlockModel,
  hueOf,
  spaceBetween,
  toBlockModel,
  typescriptLanguage,
} from "../../src/blocks/index.ts";
import type {
  Block,
  BlockModel,
  CstNode,
  Language,
  ListSlot,
  Slot,
} from "../../src/blocks/index.ts";
import { readFixture, SINKS } from "./corpus.ts";

/**
 * The functions of the block model a check exercises, so a check can run against the real modules or a mutant of one of them.
 */
export interface BlockKit {
  /** The language the checks' programs are written in. */
  readonly language: Language;
  readonly argumentsOf: typeof argumentsOf;
  readonly blockDefinitions: typeof blockDefinitions;
  readonly blockFromSource: typeof blockFromSource;
  readonly fromBlockModel: typeof fromBlockModel;
  readonly spaceBetween: typeof spaceBetween;
  readonly toBlockModel: typeof toBlockModel;
}

/** The real block model, checked on TypeScript. */
export const REAL_KIT: BlockKit = {
  language: typescriptLanguage,
  argumentsOf,
  blockDefinitions,
  blockFromSource,
  fromBlockModel,
  spaceBetween,
  toBlockModel,
};

/**
 * A named check of the block model.
 */
export interface BlockCheck {
  readonly name: string;
  /**
   * Runs the check.
   * @param kit - The implementation to check.
   * @returns A description of each failure, empty when the check passes.
   */
  readonly run: (kit: BlockKit) => readonly string[];
}

const ROOT = join(import.meta.dirname, "..", "..");
/** Real files of the repository that a quick check round-trips besides the fixtures. */
const QUICK_FILES = ["src/models/life.ts", "src/blocks/block-model.ts", "test/support/mutate.ts"];

/**
 * Prints the blocks of a program back to text.
 * @param kit - The implementation.
 * @param model - The blocks.
 * @returns The text.
 */
export function printModel(kit: BlockKit, model: BlockModel): string {
  return kit.language.print(kit.fromBlockModel(kit.language, model));
}

/**
 * Parses a program into blocks.
 * @param kit - The implementation.
 * @param source - The program text.
 * @param fileName - A name whose extension selects the dialect.
 * @returns The blocks.
 */
export function modelOf(kit: BlockKit, source: string, fileName = "model.ts"): BlockModel {
  return kit.toBlockModel(kit.language, kit.language.parse(source, fileName));
}

/**
 * The shape of a syntax tree without its trivia: the kinds and token texts, nested, which two programs share when they parse to the same tree however they are spaced.
 * @param node - A tree.
 * @returns The shape as text.
 */
export function skeleton(node: CstNode): string {
  if (node.type === "token") {
    return node.text === "" ? "" : `${node.kind}:${node.text}`;
  }
  const inner = node.children.map(skeleton).filter((part) => part !== "");

  return `${node.kind}(${inner.join(" ")})`;
}

function quickSources(): readonly (readonly [string, string])[] {
  return [
    ...SINKS.map((name) => [name, readFixture(name)] as const),
    ...QUICK_FILES.map((path) => [path, readFileSync(join(ROOT, path), "utf8")] as const),
  ];
}

/**
 * Round-trips programs through blocks and back, collecting each that does not print to its own text.
 * @param kit - The implementation.
 * @param sources - Pairs of a name, whose extension selects the dialect, and the text.
 * @returns The names of the programs that changed.
 */
export function roundTripFailures(
  kit: BlockKit,
  sources: readonly (readonly [string, string])[],
): readonly string[] {
  const failures: string[] = [];
  for (const [name, source] of sources) {
    try {
      if (printModel(kit, modelOf(kit, source, name)) !== source) {
        failures.push(name);
      }
    } catch (error) {
      failures.push(`${name}: ${String(error)}`);
    }
  }

  return failures;
}

/** The statement list of a block's first list slot. */
function listOf(block: Block): ListSlot {
  const list = block.slots.find((slot) => slot.type === "list");
  if (list?.type !== "list") {
    throw new Error(`${block.kind} has no list`);
  }

  return list;
}

/** The block in a block's value slot at a position among its value slots. */
function valueOf(block: Block, position: number): Block {
  const value = block.slots.filter((slot) => slot.type === "value")[position];
  if (value?.block === undefined) {
    throw new Error(`${block.kind} has no value ${String(position)}`);
  }

  return value.block;
}

function replaceSlot(block: Block, from: Slot, to: Slot): Block {
  return { ...block, slots: block.slots.map((slot) => (slot === from ? to : slot)) };
}

function withItems(block: Block, items: readonly Block[]): Block {
  const list = listOf(block);

  return replaceSlot(block, list, { ...list, items });
}

/** The block of the body of a function, a class or a block statement: its first value that holds a list of statements, searched depth first. */
function bodyOf(block: Block): Block {
  for (const slot of block.slots) {
    if (slot.type === "list" && slot.form === "statements") {
      return block;
    }
    if (slot.type === "value" && slot.block !== undefined && !slot.block.token) {
      try {
        return bodyOf(slot.block);
      } catch {
        // This value holds no body; the next one may.
      }
    }
  }
  throw new Error(`${block.kind} has no body`);
}

/** Replaces the body found by {@link bodyOf} inside a block. */
function withBody(block: Block, body: Block): Block {
  if (block.slots.some((slot) => slot.type === "list" && slot.form === "statements")) {
    return body;
  }

  return {
    ...block,
    slots: block.slots.map((slot) => {
      if (slot.type !== "value" || slot.block === undefined || slot.block.token) {
        return slot;
      }
      try {
        bodyOf(slot.block);
      } catch {
        return slot;
      }

      return { ...slot, block: withBody(slot.block, body) };
    }),
  };
}

function statements(model: BlockModel): readonly Block[] {
  return listOf(model.root).items;
}

function withStatements(model: BlockModel, items: readonly Block[]): BlockModel {
  return { ...model, root: withItems(model.root, items) };
}

function itemAt(items: readonly Block[], index: number): Block {
  const item = items[index];
  if (item === undefined) {
    throw new Error(`no item ${String(index)}`);
  }

  return item;
}

function renamed(block: Block, text: string): Block {
  const slot = block.slots[0];
  if (slot?.type !== "token") {
    throw new Error(`${block.kind} is not a token block`);
  }

  return { ...block, slots: [{ ...slot, text }] };
}

/** An edit of a program's blocks, and the text it must print to. */
interface EditCase {
  readonly name: string;
  readonly source: string;
  readonly edit: (model: BlockModel, kit: BlockKit) => BlockModel;
  readonly expected: string;
}

const EDITS: readonly EditCase[] = [
  {
    edit: (model) => {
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
    edit: (model) => {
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
    edit: (model) => {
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
    edit: (model, kit) => {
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
    edit: (model, kit) => {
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
    edit: (model, kit) => {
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
    edit: (model, kit) => {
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
    edit: (model) => {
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
    edit: (model) => {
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
    edit: (model) => {
      const items = statements(model);

      return withStatements(
        model,
        items.map((item) =>
          item.kind === "ExpressionStatement" && valueOf(item, 0).token
            ? {
                ...item,
                slots: item.slots.map((slot) =>
                  slot.type === "value" && slot.block !== undefined
                    ? { ...slot, block: renamed(slot.block, "fixed") }
                    : slot,
                ),
              }
            : item,
        ),
      );
    },
    expected: "function ( { class = ;;; <<< ",
    name: "edits broken code without losing it",
    source: "function ( { class = ;;; <<< ",
  },
];

/** Canonical spacing between pairs of tokens, as `previous`, `next`, the parent kind and the gap. */
const SPACING: readonly (readonly [string, string, string, string, string, string])[] = [
  ["Identifier", "a", "PlusToken", "+", "BinaryExpression", " "],
  ["Identifier", "f", "OpenParenToken", "(", "CallExpression", ""],
  ["Identifier", "a", "CommaToken", ",", "SyntaxList", ""],
  ["CommaToken", ",", "Identifier", "b", "SyntaxList", " "],
  ["Identifier", "a", "DotToken", ".", "PropertyAccessExpression", ""],
  ["ConstKeyword", "const", "Identifier", "x", "VariableDeclarationList", " "],
  ["MinusToken", "-", "MinusToken", "-", "PrefixUnaryExpression", " "],
  ["OpenBraceToken", "{", "CloseBraceToken", "}", "Block", ""],
  ["Identifier", "a", "ColonToken", ":", "PropertyAssignment", ""],
];

function spacingFailures(kit: BlockKit): readonly string[] {
  return SPACING.flatMap(([kind, text, nextKind, nextText, parent, gap]) => {
    const got = kit.spaceBetween(
      { kind, parent, text },
      { kind: nextKind, parent, text: nextText },
    );

    return got === gap ? [] : [`${text} ${nextText}: ${JSON.stringify(got)}`];
  });
}

function editFailures(kit: BlockKit): readonly string[] {
  return EDITS.flatMap((edit) => {
    try {
      const printed = printModel(kit, edit.edit(modelOf(kit, edit.source), kit));
      if (printed !== edit.expected) {
        return [`${edit.name}: ${JSON.stringify(printed)}`];
      }
      if (
        skeleton(kit.language.parse(printed, "model.ts")) !==
        skeleton(kit.language.parse(edit.expected, "model.ts"))
      ) {
        return [`${edit.name}: parses to another tree`];
      }

      return [];
    } catch (error) {
      return [`${edit.name}: ${String(error)}`];
    }
  });
}

function templateFailures(kit: BlockKit): readonly string[] {
  return kit.blockDefinitions(kit.language).flatMap((definition) => {
    const { template } = definition;
    if (template === undefined) {
      return [];
    }
    const model = modelOf(kit, template);
    const fresh = kit.blockFromSource(kit.language, template, definition.kind);
    const fromTemplate = statements(model).map((item) =>
      item.kind === definition.kind
        ? fresh
        : kit.blockFromSource(kit.language, template, item.kind),
    );
    const printed = printModel(kit, withStatements(model, fromTemplate));

    return printed === template ? [] : [`${definition.kind}: ${JSON.stringify(printed)}`];
  });
}

function definitionFailures(kit: BlockKit): readonly string[] {
  const definitions = kit.blockDefinitions(kit.language);
  const byKind = new Map(definitions.map((definition) => [definition.kind, definition]));
  const failures = kit.language.kindNames
    .filter((kind) => !byKind.has(kind))
    .map((kind) => `${kind} has no definition`);
  for (const definition of definitions) {
    const placeholders = definition.message0.match(/%\d+/g) ?? [];
    if (placeholders.length !== definition.args0.length) {
      failures.push(`${definition.kind}: message and arguments disagree`);
    }
    if (
      definition.colour !== hueOf(kit.language, definition.kind) ||
      definition.category !== kit.language.categoryOf(definition.kind)
    ) {
      failures.push(`${definition.kind}: colour or category not from its kind`);
    }
  }
  if (new Set(definitions.map((definition) => definition.type)).size !== definitions.length) {
    failures.push("two definitions share a type");
  }

  return failures;
}

function orderFailures(kit: BlockKit): readonly string[] {
  const block = kit.blockFromSource(
    kit.language,
    "if (ready) { go(); } else { wait(); }",
    "IfStatement",
  );
  const shown = kit
    .argumentsOf(block)
    .map((argument) => ("text" in argument ? argument.text : argument.type));
  const expected = ["if", "input_value", "input_value", "else", "input_value"];

  return shown.join(" ") === expected.join(" ") ? [] : [`if reads ${shown.join(" ")}`];
}

/** Every check, by name. */
export const BLOCK_CHECKS: readonly BlockCheck[] = [
  { name: "round trip", run: (kit) => roundTripFailures(kit, quickSources()) },
  { name: "edits", run: editFailures },
  { name: "canonical templates", run: templateFailures },
  { name: "definitions", run: definitionFailures },
  { name: "argument order", run: orderFailures },
  { name: "spacing", run: spacingFailures },
];

/**
 * The names of the checks an implementation fails.
 * @param kit - The implementation.
 * @returns The names, empty when every check passes.
 */
export function failingChecks(kit: BlockKit): readonly string[] {
  return BLOCK_CHECKS.filter((check) => check.run(kit).length > 0).map((check) => check.name);
}
