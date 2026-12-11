import {
  argumentsOf,
  blockDefinitions,
  blockFromSource,
  fromBlockModel,
  hueOf,
  pythonLanguage,
  spaceBetween,
  toBlockModel,
  typescriptLanguage,
} from "../../src/blocks/index.ts";
import type { BlockModel, CstNode, Language } from "../../src/blocks/index.ts";
import { statements, withStatements } from "./block-edits.ts";
import type { EditCase } from "./block-edits.ts";
import { PYTHON_CASES } from "./python-cases.ts";
import { TYPESCRIPT_CASES } from "./typescript-cases.ts";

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

/** Canonical spacing between two tokens: the previous token's kind and text, the next's, the parent kind and the gap. */
export type SpacingCase = readonly [string, string, string, string, string, string];

/**
 * The programs and expectations the checks run for one language.
 */
export interface LanguageCases {
  /** A file name of the language, which parses as its main dialect. */
  readonly fileName: string;
  /**
   * The programs the quick round trip reads.
   * @returns Pairs of a name and the text.
   */
  readonly quickSources: () => readonly (readonly [string, string])[];
  readonly edits: readonly EditCase[];
  readonly spacing: readonly SpacingCase[];
  /** A program, the kind of a block in it, and the text or input type of each argument the block shows, in order. */
  readonly order: {
    readonly source: string;
    readonly kind: string;
    readonly expected: readonly string[];
  };
  /** Programs and the offsets of their syntax errors in order, none for a program that parses. */
  readonly syntaxErrors: readonly { readonly source: string; readonly starts: readonly number[] }[];
  /**
   * Every kind of the grammar's own table, which the language's kinds must cover.
   * @returns The kind names.
   */
  readonly grammarKinds: () => readonly string[];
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

/** The real block model, checked on Python. */
export const PYTHON_KIT: BlockKit = {
  ...REAL_KIT,
  language: pythonLanguage,
  spaceBetween: pythonLanguage.canonicalPrinter.spaceBetween,
};

const CASES = new Map<string, LanguageCases>([
  [typescriptLanguage.id, TYPESCRIPT_CASES],
  [pythonLanguage.id, PYTHON_CASES],
]);

function casesOf(language: Language): LanguageCases {
  const cases = CASES.get(language.id);
  if (cases === undefined) {
    throw new Error(`no block checks for ${language.title}`);
  }

  return cases;
}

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
 * @param fileName - A name whose extension selects the dialect; defaults to the language's own.
 * @returns The blocks.
 */
export function modelOf(kit: BlockKit, source: string, fileName?: string): BlockModel {
  return kit.toBlockModel(
    kit.language,
    kit.language.parse(source, fileName ?? casesOf(kit.language).fileName),
  );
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

function spacingFailures(kit: BlockKit): readonly string[] {
  return casesOf(kit.language).spacing.flatMap(([kind, text, nextKind, nextText, parent, gap]) => {
    const got = kit.spaceBetween(
      { kind, parent, text },
      { kind: nextKind, parent, text: nextText },
    );

    return got === gap ? [] : [`${text} ${nextText}: ${JSON.stringify(got)}`];
  });
}

function editFailures(kit: BlockKit): readonly string[] {
  const { edits, fileName } = casesOf(kit.language);

  return edits.flatMap((edit) => {
    try {
      const printed = printModel(kit, edit.edit(modelOf(kit, edit.source), kit));
      if (printed !== edit.expected) {
        return [`${edit.name}: ${JSON.stringify(printed)}`];
      }
      if (
        skeleton(kit.language.parse(printed, fileName)) !==
        skeleton(kit.language.parse(edit.expected, fileName))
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

function grammarFailures(kit: BlockKit): readonly string[] {
  const kinds = new Set(kit.language.kindNames);

  return casesOf(kit.language)
    .grammarKinds()
    .filter((kind) => !kinds.has(kind))
    .map((kind) => `${kind} of the grammar is not a kind of the language`);
}

function orderFailures(kit: BlockKit): readonly string[] {
  const { order } = casesOf(kit.language);
  const block = kit.blockFromSource(kit.language, order.source, order.kind);
  const shown = kit
    .argumentsOf(block)
    .map((argument) => ("text" in argument ? argument.text : argument.type));

  return shown.join(" ") === order.expected.join(" ")
    ? []
    : [`${order.kind} reads ${shown.join(" ")}`];
}

function kindsOfTree(node: CstNode, into: Set<string>): Set<string> {
  into.add(node.kind);
  if (node.type === "branch") {
    for (const child of node.children) {
      kindsOfTree(child, into);
    }
  }

  return into;
}

/** Every program of the quick sources that parses holds only the kinds of the language, none of them the error kind of code that did not parse, so no token was lost to a gap the builder had to patch. */
function treeKindFailures(kit: BlockKit): readonly string[] {
  const kinds = new Set(kit.language.kindNames);

  return casesOf(kit.language)
    .quickSources()
    .filter(([name, source]) => kit.language.syntaxErrors(source, name).length === 0)
    .flatMap(([name, source]) =>
      [...kindsOfTree(kit.language.parse(source, name), new Set())]
        .filter((kind) => !kinds.has(kind) || kind === "ERROR")
        .map((kind) => `${name} holds ${kind}`),
    );
}

function syntaxErrorFailures(kit: BlockKit): readonly string[] {
  const { fileName, syntaxErrors } = casesOf(kit.language);

  return syntaxErrors.flatMap(({ source, starts }) => {
    const found = kit.language.syntaxErrors(source, fileName).map((error) => error.start);

    return found.join() === starts.join()
      ? []
      : [`${JSON.stringify(source)}: errors at ${found.join()}, expected ${starts.join()}`];
  });
}

/** Every check, by name. */
export const BLOCK_CHECKS: readonly BlockCheck[] = [
  {
    name: "round trip",
    run: (kit) => roundTripFailures(kit, casesOf(kit.language).quickSources()),
  },
  { name: "edits", run: editFailures },
  { name: "canonical templates", run: templateFailures },
  { name: "definitions", run: definitionFailures },
  { name: "grammar kinds", run: grammarFailures },
  { name: "tree kinds", run: treeKindFailures },
  { name: "argument order", run: orderFailures },
  { name: "spacing", run: spacingFailures },
  { name: "syntax errors", run: syntaxErrorFailures },
];

/**
 * The names of the checks an implementation fails.
 * @param kit - The implementation.
 * @returns The names, empty when every check passes.
 */
export function failingChecks(kit: BlockKit): readonly string[] {
  return BLOCK_CHECKS.filter((check) => {
    try {
      return check.run(kit).length > 0;
    } catch {
      // A check that cannot even run on the implementation has caught it.
      return true;
    }
  }).map((check) => check.name);
}
