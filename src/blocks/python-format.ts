import { wouldMerge } from "./format.ts";
import type { TokenContext } from "./format.ts";

/** Tokens that never have a space before them. */
const TIGHT_BEFORE = new Set(["')'", "','", "'.'", "':'", "';'", "']'", "'}'", "type_conversion"]);
/** Tokens that never have a space after them. */
const TIGHT_AFTER = new Set(["'('", "'.'", "'['", "'{'"]);
/** Tokens after which an opening parenthesis or bracket starts a call, a subscript or type parameters rather than a new operand. */
const CALLABLE_END = new Set(["')'", "']'", "identifier", "string_end"]);
/** Nodes whose star or double star unpacks the value after it, written tight against it. */
const UNPACKING = new Set([
  "dictionary_splat",
  "dictionary_splat_pattern",
  "list_splat",
  "list_splat_pattern",
  "parenthesized_list_splat",
  "splat_type",
]);
const STARS = new Set(["'*'", "'**'"]);
const SIGNS = new Set(["'+'", "'-'", "'~'"]);
/** Nodes whose equals sign binds a keyword to its value, written with no space around it. */
const KEYWORD_EQUALS = new Set(["default_parameter", "keyword_argument", "keyword_pattern"]);
/** Nodes whose colon separates the bounds of a slice or opens a format specifier, written with no space after it. */
const TIGHT_COLON = new Set(["format_specifier", "slice"]);
/** A string's own text and its closing quote, which never take a space before them: the text is the string's, not the printer's. */
const STRING_PARTS = new Set(["string_content", "string_end"]);
/** Keywords that start a clause of a compound statement on its own line, by the clause. */
const CLAUSE_KEYWORDS = new Map([
  ["'elif'", "elif_clause"],
  ["'else'", "else_clause"],
  ["'except'", "except_clause"],
  ["'finally'", "finally_clause"],
]);
/** Tokens that start a definition or a further decorator on its own line when they follow a decorator. */
const DEFINITION_STARTS = new Map([
  ["'@'", "decorator"],
  ["'async'", "function_definition"],
  ["'class'", "class_definition"],
  ["'def'", "function_definition"],
]);
const SPACE = " ";
const NONE = "";
/** A line break, which the printer follows with the indentation of the statement the token belongs to. */
const LINE = "\n";

function startsLine(previous: TokenContext, next: TokenContext): boolean {
  if (CLAUSE_KEYWORDS.get(next.kind) === next.parent) {
    return true;
  }

  return DEFINITION_STARTS.get(next.kind) === next.parent && previous.kind !== "'async'";
}

function inString(previous: TokenContext, next: TokenContext): boolean {
  return (
    STRING_PARTS.has(next.kind) ||
    previous.kind === "string_start" ||
    previous.kind === "string_content" ||
    (next.parent === "interpolation" && next.kind === "'{'")
  );
}

function tightAfter(previous: TokenContext): boolean {
  if (TIGHT_AFTER.has(previous.kind)) {
    return true;
  }
  if (STARS.has(previous.kind)) {
    return UNPACKING.has(previous.parent);
  }
  if (SIGNS.has(previous.kind)) {
    return previous.parent === "unary_operator";
  }
  if (previous.kind === "'@'") {
    return previous.parent === "decorator";
  }
  if (previous.kind === "'='") {
    return KEYWORD_EQUALS.has(previous.parent);
  }

  return previous.kind === "':'" && TIGHT_COLON.has(previous.parent);
}

function tightBefore(previous: TokenContext, next: TokenContext): boolean {
  if (TIGHT_BEFORE.has(next.kind)) {
    return true;
  }
  if (next.kind === "'('" || next.kind === "'['") {
    return CALLABLE_END.has(previous.kind);
  }

  return next.kind === "'='" && KEYWORD_EQUALS.has(next.parent);
}

/**
 * The canonical gap between two Python tokens, following PEP 8: a line break before a clause keyword such as `else`, a definition after its decorators and a further decorator; nothing inside a string, after an opening bracket or a dot, before a closing bracket, a comma or a colon, between a callee and its arguments, around the equals sign of a keyword argument, after a unary sign and after the star that unpacks; one space elsewhere, and always where writing the tokens together would join them into one.
 * @param previous - The token before the gap, or `undefined` at the start of the text.
 * @param next - The token after the gap.
 * @returns `""`, `" "` or a line break.
 */
export function pythonSpaceBetween(previous: TokenContext | undefined, next: TokenContext): string {
  if (previous === undefined) {
    return NONE;
  }
  if (startsLine(previous, next)) {
    return LINE;
  }
  if (next.text === "" || inString(previous, next)) {
    return NONE;
  }
  if (wouldMerge(previous.text, next.text)) {
    return SPACE;
  }

  return tightAfter(previous) || tightBefore(previous, next) ? NONE : SPACE;
}
