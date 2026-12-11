import type { KindCategory } from "./kinds.ts";
import { pythonParser } from "./python-parser.ts";
import type { GrammarKind } from "./python-parser.ts";

/** The kind of the lists the tree builder adds around a body's statements and a bracket's items, which the grammar has no node for. Grammar kinds are lower case, so it never clashes with one. */
export const PYTHON_LIST_KIND = "SyntaxList";
/** The kind of the empty token that ends every tree and holds the trivia after the last statement. */
export const PYTHON_END_KIND = "EndOfFile";
/** The kind tree-sitter gives the code it could not parse, which is not in the grammar's table. */
export const PYTHON_ERROR_KIND = "ERROR";
/** The quote that marks a token kind written as its own text, keeping the `type` keyword apart from the `type` node. */
const QUOTE = "'";
/** Kinds the tree builder adds to the grammar's. */
const ADDED_KINDS = [PYTHON_LIST_KIND, PYTHON_END_KIND, PYTHON_ERROR_KIND];

/** Kinds that hold the whole program or a list of statements. */
const STATEMENT_NAMES = /_statement$|^(?:block|module|ERROR)$/;
/** Definitions and the clauses that continue a compound statement, which stand in a list of statements like a statement. */
const DECLARATIONS = new Set([
  "case_clause",
  "class_definition",
  "decorated_definition",
  "decorator",
  "elif_clause",
  "else_clause",
  "except_clause",
  "finally_clause",
  "function_definition",
]);
/** Names, parameters, arguments by keyword and the parts of imports: places where a token is a name rather than an operand. */
const NAMING = new Set([
  "aliased_import",
  "default_parameter",
  "dotted_name",
  "import_prefix",
  "keyword_argument",
  "keyword_separator",
  "lambda_parameters",
  "pair",
  "parameters",
  "positional_separator",
  "relative_import",
  "type_parameter",
  "typed_default_parameter",
  "typed_parameter",
  "wildcard_import",
  "with_item",
]);
const TYPES = new Set([
  "constrained_type",
  "generic_type",
  "member_type",
  "splat_type",
  "type",
  "union_type",
]);
/** A string and the format specifier of an interpolation: their tokens are text an author edits, not operands. */
const LITERAL_BRANCHES = new Set(["format_specifier", "string"]);
const LITERAL_TOKENS = new Set([
  "escape_interpolation",
  "escape_sequence",
  "float",
  "integer",
  "string_content",
  "type_conversion",
]);
const VALUE_KEYWORDS = new Set(["ellipsis", "false", "none", "true"]);
const TRIVIA = new Set(["comment", "line_continuation"]);
const STRING_QUOTES = new Set(["string_end", "string_start"]);
const WORD = /^[A-Za-z_][\w ]*$/;

/**
 * The kind name of a grammar node: its type for a named node, its text in quotes for an anonymous token.
 * @param kind - The node's type and whether it is named.
 * @returns The kind name.
 */
export function kindNameOf(kind: GrammarKind): string {
  return kind.named ? kind.type : `${QUOTE}${kind.type}${QUOTE}`;
}

let names: readonly string[] | undefined;
let known: ReadonlySet<string> | undefined;

/**
 * Every kind a Python tree can hold: each visible kind of the grammar's parse table, then the list, end-of-file and error kinds the tree builder adds.
 * @returns The kind names.
 * @throws Error when the parser is not loaded.
 */
export function pythonKindNames(): readonly string[] {
  names ??= [...pythonParser().kinds.map(kindNameOf), ...ADDED_KINDS];

  return names;
}

function isQuoted(kind: string): boolean {
  return kind.length > QUOTE.length && kind.startsWith(QUOTE) && kind.endsWith(QUOTE);
}

function branchCategory(kind: string): KindCategory {
  if (DECLARATIONS.has(kind) || NAMING.has(kind)) {
    return "declaration";
  }
  if (STATEMENT_NAMES.test(kind)) {
    return "statement";
  }
  if (TYPES.has(kind)) {
    return "type";
  }

  return LITERAL_BRANCHES.has(kind) ? "literal" : "expression";
}

/**
 * The category of a Python kind.
 * @param kind - A name from {@link pythonKindNames}.
 * @returns The category: keywords and punctuation for anonymous tokens by their text, literals, value keywords and names for named tokens, and statements, declarations, types and expressions for branches.
 * @throws RangeError when the name is not a kind of the grammar.
 */
export function pythonCategoryOf(kind: string): KindCategory {
  known ??= new Set(pythonKindNames());
  if (!known.has(kind)) {
    throw new RangeError(`${kind} is not a Python syntax kind`);
  }
  if (kind === PYTHON_LIST_KIND) {
    return "list";
  }
  if (kind === PYTHON_END_KIND || kind === "identifier") {
    return "token";
  }
  if (isQuoted(kind)) {
    return WORD.test(kind.slice(QUOTE.length, -QUOTE.length)) ? "keyword" : "punctuation";
  }
  if (TRIVIA.has(kind)) {
    return "trivia";
  }
  if (LITERAL_TOKENS.has(kind)) {
    return "literal";
  }
  if (VALUE_KEYWORDS.has(kind)) {
    return "keyword";
  }

  return STRING_QUOTES.has(kind) ? "punctuation" : branchCategory(kind);
}

/**
 * The fixed text of a Python token kind.
 * @param kind - A name from {@link pythonKindNames}.
 * @returns The text of an anonymous token, `undefined` for a named kind, whose text varies or which is a branch.
 */
export function pythonTokenText(kind: string): string | undefined {
  return isQuoted(kind) ? kind.slice(QUOTE.length, -QUOTE.length) : undefined;
}
