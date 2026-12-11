import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { pythonLanguage } from "../src/blocks/index.ts";
import type { CanonicalPrinter, Language } from "../src/blocks/index.ts";
import { isRecord } from "../src/search/internal.ts";
import { failingChecks, PYTHON_KIT } from "./support/block-checks.ts";
import type { BlockKit } from "./support/block-checks.ts";
import { loadLanguages } from "./support/languages.ts";
import { loadMutant } from "./support/mutate.ts";
import type { Mutation } from "./support/mutate.ts";

const BLOCKS = path.resolve(import.meta.dirname, "../src/blocks");

beforeAll(loadLanguages);

/** A module of the Python language a mutation breaks. */
type PythonModule =
  "block-model.ts" | "python-cst.ts" | "python-format.ts" | "python-kinds.ts" | "python.ts";

/** A deliberate breakage of one module behind the Python language, and every check that catches it. */
interface PythonMutation extends Mutation {
  readonly file: PythonModule;
  readonly caughtBy: readonly string[];
}

/** The exports of the modules behind the Python language that a mutant may replace. */
interface PythonParts {
  readonly pythonLanguage: Language;
  readonly parsePython: Language["parse"];
  readonly pythonSyntaxErrors: Language["syntaxErrors"];
  readonly pythonCategoryOf: Language["categoryOf"];
  readonly pythonKindNames: () => readonly string[];
  readonly pythonSpaceBetween: CanonicalPrinter["spaceBetween"];
  readonly toBlockModel: BlockKit["toBlockModel"];
  readonly fromBlockModel: BlockKit["fromBlockModel"];
  readonly blockFromSource: BlockKit["blockFromSource"];
}

function isPythonParts(loaded: unknown): loaded is Partial<PythonParts> {
  return (
    isRecord(loaded) &&
    (isRecord(loaded.pythonLanguage) ||
      typeof loaded.parsePython === "function" ||
      typeof loaded.pythonKindNames === "function" ||
      typeof loaded.pythonSpaceBetween === "function" ||
      typeof loaded.toBlockModel === "function")
  );
}

/**
 * The kit that runs the checks through a mutant: a mutated language module replaces the language, a mutated tree builder its parser and syntax errors, a mutated kind table its kinds, a mutated printer its spacing, and a mutated block model the model's functions.
 * @param parts - The mutant's exports.
 * @returns The kit.
 */
function mutatedKit(parts: Partial<PythonParts>): BlockKit {
  const spacing = parts.pythonSpaceBetween ?? pythonLanguage.canonicalPrinter.spaceBetween;
  const language: Language = parts.pythonLanguage ?? {
    ...pythonLanguage,
    canonicalPrinter: { ...pythonLanguage.canonicalPrinter, spaceBetween: spacing },
    categoryOf: parts.pythonCategoryOf ?? pythonLanguage.categoryOf,
    kindNames: parts.pythonKindNames?.() ?? pythonLanguage.kindNames,
    parse: parts.parsePython ?? pythonLanguage.parse,
    syntaxErrors: parts.pythonSyntaxErrors ?? pythonLanguage.syntaxErrors,
  };

  return {
    ...PYTHON_KIT,
    blockFromSource: parts.blockFromSource ?? PYTHON_KIT.blockFromSource,
    fromBlockModel: parts.fromBlockModel ?? PYTHON_KIT.fromBlockModel,
    language,
    spaceBetween: language.canonicalPrinter.spaceBetween,
    toBlockModel: parts.toBlockModel ?? PYTHON_KIT.toBlockModel,
  };
}

const MUTATIONS: readonly PythonMutation[] = [
  {
    caughtBy: ["edits", "tree kinds"],
    file: "python-cst.ts",
    from: "      return this.token(node, text);",
    name: "a token is dropped",
    to: "      return node.kind === \"')'\" ? [] : this.token(node, text);",
  },
  {
    caughtBy: [
      "round trip",
      "edits",
      "canonical templates",
      "definitions",
      "tree kinds",
      "argument order",
    ],
    file: "python-cst.ts",
    from: "      return { leading: gap, tokens: [] };",
    name: "trivia is dropped",
    to: '      return { leading: "", tokens: [] };',
  },
  {
    caughtBy: ["edits", "canonical templates", "argument order"],
    file: "python-cst.ts",
    from: 'if (child.kind === "block" && previous?.kind === BODY_OPENER',
    name: "a body's colon is left outside the body, so its statements are no statement input",
    to: 'if (child.kind === "no-block" && previous?.kind === BODY_OPENER',
  },
  {
    caughtBy: ["edits"],
    file: "python-cst.ts",
    from: '  "argument_list",\n  "class_pattern",',
    name: "a call's arguments are not a list, so no separator is added",
    to: '  "class_pattern",',
  },
  {
    caughtBy: ["syntax errors"],
    file: "python-cst.ts",
    from: "        } else if (indent !== depth) {",
    name: "a dedent to no outer level is lost",
    to: "        } else if (indent.length < 0) {",
  },
  {
    caughtBy: ["syntax errors"],
    file: "python-cst.ts",
    from: '        if (node.type === "block" && !(indent.startsWith(owner) && indent.length > owner.length)) {',
    name: "a body indented no deeper than its statement is accepted",
    to: '        if (node.type === "no-block" && !(indent.startsWith(owner) && indent.length > owner.length)) {',
  },
  {
    caughtBy: ["syntax errors"],
    file: "python-cst.ts",
    from: '  ["print_statement", "Python 3 has no print statement: call print()"],',
    name: "a Python 2 print statement is accepted",
    to: "",
  },
  {
    caughtBy: ["edits"],
    file: "python.ts",
    from: 'const PEP8_INDENT = "    ";',
    name: "the indentation of a new body is off",
    to: 'const PEP8_INDENT = "  ";',
  },
  {
    caughtBy: ["edits"],
    file: "python.ts",
    from: '      ["\',\'", ","],',
    name: "the list separator is wrong",
    to: '      ["\',\'", ";"],',
  },
  {
    caughtBy: ["edits"],
    file: "python.ts",
    from: "      sameLine: /^[\\t ]*#[^\\n]*(?=\\n)/,",
    name: "a trailing comment no longer travels with its statement",
    to: "      sameLine: /^[\\t ]*\\/\\/[^\\n]*(?=\\n)/,",
  },
  {
    caughtBy: [
      "round trip",
      "edits",
      "canonical templates",
      "definitions",
      "grammar kinds",
      "tree kinds",
      "argument order",
    ],
    file: "python-kinds.ts",
    from: "names ??= [...pythonParser().kinds.map(kindNameOf), ...ADDED_KINDS];",
    name: "the generic definitions of the grammar's tokens are missing",
    to: "names ??= [...pythonParser().kinds.filter((kind) => kind.named).map(kindNameOf), ...ADDED_KINDS];",
  },
  {
    caughtBy: ["edits", "canonical templates", "spacing"],
    file: "python-format.ts",
    from: "  if (CLAUSE_KEYWORDS.get(next.kind) === next.parent) {",
    name: "a new else clause is not put on its own line",
    to: "  if (CLAUSE_KEYWORDS.get(next.kind) === undefined) {",
  },
  {
    caughtBy: ["edits", "canonical templates", "spacing"],
    file: "python-format.ts",
    from: "  return tightAfter(previous) || tightBefore(previous, next) ? NONE : SPACE;",
    name: "the canonical printer leaves no space between tokens",
    to: "  return NONE;",
  },
  {
    caughtBy: ["edits"],
    file: "block-model.ts",
    from: '    return gap.endsWith("\\n") ? gap + place.line : gap;',
    name: "a token put on a new line is not indented to its statement",
    to: "    return gap;",
  },
];

describe("mutations of the Python language", () => {
  it("passes every check unbroken", () => {
    expect(failingChecks(PYTHON_KIT)).toEqual([]);
  });

  for (const mutation of MUTATIONS) {
    it(`catches the breakage: ${mutation.name}`, async () => {
      const mutant = await loadMutant(path.join(BLOCKS, mutation.file), mutation, isPythonParts);
      const caught = failingChecks(mutatedKit(mutant));
      expect(caught.toSorted()).toEqual([...mutation.caughtBy].toSorted());
    });
  }
});
