import type { CommentStyle } from "./language.ts";

/**
 * The token on one side of a gap: its syntax kind, its text and the kind of the node it belongs to.
 */
export interface TokenContext {
  readonly kind: string;
  readonly text: string;
  readonly parent: string;
}

/** The conventional indentation of one level in TypeScript, used when a source has no indented line to learn from. */
export const DEFAULT_INDENT_UNIT = "  ";

const IDENTIFIER_CHARACTER = /[\w$\u0080-￿]/u;
const LEADING_INDENT = /^[\t ]*/;

/** Tokens that never have a space before them. */
const TIGHT_BEFORE = new Set([
  "CloseBracketToken",
  "CloseParenToken",
  "CommaToken",
  "DotToken",
  "QuestionDotToken",
  "SemicolonToken",
]);
/** Tokens that never have a space after them. */
const TIGHT_AFTER = new Set([
  "AtToken",
  "DotDotDotToken",
  "DotToken",
  "HashToken",
  "OpenBracketToken",
  "OpenParenToken",
  "QuestionDotToken",
]);
/** Tokens after which an opening parenthesis or bracket starts a call, an index or a type argument list rather than a new operand. */
const CALLABLE_END = new Set([
  "CloseBracketToken",
  "CloseParenToken",
  "GreaterThanToken",
  "Identifier",
  "ImportKeyword",
  "NoSubstitutionTemplateLiteral",
  "PrivateIdentifier",
  "QuestionDotToken",
  "StringLiteral",
  "SuperKeyword",
  "TemplateTail",
  "ThisKeyword",
]);
/** Nodes whose angle brackets enclose type arguments or parameters, which sit tight against their contents. */
const TYPE_ARGUMENT_OWNERS = new Set([
  "CallExpression",
  "ClassDeclaration",
  "ClassExpression",
  "ExpressionWithTypeArguments",
  "FunctionDeclaration",
  "FunctionExpression",
  "InterfaceDeclaration",
  "MethodDeclaration",
  "MethodSignature",
  "NewExpression",
  "TaggedTemplateExpression",
  "TypeAliasDeclaration",
  "TypeQuery",
  "TypeReference",
]);
/** Nodes whose colon separates a name from its type or a label from its statement, written tight against the name. */
const SPACED_COLON_OWNERS = new Set(["ConditionalExpression", "ConditionalType"]);
/** Operators that are doubled into a different token when written without a space, such as `- -x`. */
const DOUBLING = new Set(["+", "-"]);

function lastCharacter(text: string): string {
  return text.slice(-1);
}

function firstCharacter(text: string): string {
  return text.slice(0, 1);
}

/**
 * Whether two tokens written with nothing between them would be read as one token.
 * @param before - The text of the first token.
 * @param after - The text of the second token.
 * @returns Whether a space is needed to keep them apart.
 */
export function wouldMerge(before: string, after: string): boolean {
  const end = lastCharacter(before);
  const start = firstCharacter(after);
  if (end === "" || start === "") {
    return false;
  }
  if (IDENTIFIER_CHARACTER.test(end) && IDENTIFIER_CHARACTER.test(start)) {
    return true;
  }

  return (DOUBLING.has(end) && end === start) || (end === "/" && (start === "/" || start === "*"));
}

function tightAroundAngle(token: TokenContext): boolean {
  return (
    (token.kind === "LessThanToken" || token.kind === "GreaterThanToken") &&
    TYPE_ARGUMENT_OWNERS.has(token.parent)
  );
}

function tightBefore(previous: TokenContext, next: TokenContext): boolean {
  if (
    TIGHT_BEFORE.has(next.kind) ||
    next.kind === "TemplateMiddle" ||
    next.kind === "TemplateTail"
  ) {
    return true;
  }
  if (next.kind === "CloseBraceToken" && previous.kind === "OpenBraceToken") {
    return true;
  }
  if (next.kind === "ColonToken" || next.kind === "QuestionToken") {
    return !SPACED_COLON_OWNERS.has(next.parent);
  }
  if (next.kind === "ExclamationToken" && next.parent === "NonNullExpression") {
    return true;
  }
  if (
    (next.kind === "PlusPlusToken" || next.kind === "MinusMinusToken") &&
    next.parent === "PostfixUnaryExpression"
  ) {
    return true;
  }
  if (next.kind === "OpenParenToken" || next.kind === "OpenBracketToken") {
    return CALLABLE_END.has(previous.kind);
  }
  if (tightAroundAngle(next)) {
    return next.kind === "GreaterThanToken" || CALLABLE_END.has(previous.kind);
  }

  return false;
}

function tightAfter(previous: TokenContext): boolean {
  if (TIGHT_AFTER.has(previous.kind) || previous.kind === "TemplateHead") {
    return true;
  }
  if (previous.kind === "TemplateMiddle" || tightAroundAngle(previous)) {
    return previous.kind !== "GreaterThanToken";
  }

  return previous.parent === "PrefixUnaryExpression" && previous.kind !== "Identifier";
}

/**
 * The canonical gap between two tokens on one line: nothing where the language reads them tight (before a comma, after an opening bracket, between a callee and its arguments), one space elsewhere, and always a space where writing them together would join them into one token.
 * @param previous - The token before the gap, or `undefined` at the start of the text.
 * @param next - The token after the gap.
 * @returns `""` or `" "`.
 */
export function spaceBetween(previous: TokenContext | undefined, next: TokenContext): string {
  if (previous === undefined || next.text === "") {
    return "";
  }
  if (wouldMerge(previous.text, next.text)) {
    return " ";
  }
  if (tightAfter(previous) || tightBefore(previous, next)) {
    return "";
  }

  return " ";
}

/**
 * The indentation of the line that a piece of text ends on, given the indentation of the line it starts on.
 * @param current - The indentation of the line before the text.
 * @param text - Text that continues that line, possibly over several lines.
 * @returns The leading whitespace of the text's last line, or `current` when the text has no line break.
 */
export function indentAfter(current: string, text: string): string {
  const lastBreak = text.lastIndexOf("\n");
  if (lastBreak === -1) {
    return current;
  }

  return LEADING_INDENT.exec(text.slice(lastBreak + 1))?.[0] ?? "";
}

/**
 * Learns how a source indents one level: the narrowest indentation of any line, a tab when lines are indented with tabs.
 * @param source - The program text.
 * @param conventional - The language's conventional indentation of one level.
 * @returns The indentation of one level, `conventional` when no line is indented.
 */
export function indentUnitOf(source: string, conventional: string): string {
  let narrowest: string | undefined;
  for (const line of source.split("\n")) {
    const indent = LEADING_INDENT.exec(line)?.[0] ?? "";
    if (indent !== "" && indent.length < line.length) {
      if (indent.startsWith("\t")) {
        return "\t";
      }
      if (narrowest === undefined || indent.length < narrowest.length) {
        narrowest = indent;
      }
    }
  }

  return narrowest ?? conventional;
}

/**
 * Moves every line after a line break in a piece of trivia right or left, keeping the characters the lines are indented with.
 * @param trivia - Whitespace and comments.
 * @param shift - How many columns to move by; negative moves left, never past the margin.
 * @param fill - The character a widened indentation is padded with.
 * @returns The trivia with each line break's following indentation changed by `shift`.
 */
export function shiftIndent(trivia: string, shift: number, fill: string): string {
  if (shift === 0 || !trivia.includes("\n")) {
    return trivia;
  }

  return trivia.replaceAll(/\n([\t ]*)/g, (_, indent: string) => {
    const width = Math.max(0, indent.length + shift);

    return `\n${width <= indent.length ? indent.slice(0, width) : indent + fill.repeat(width - indent.length)}`;
  });
}

/**
 * The comments in a piece of trivia, one per line with their indentation removed: what the block view shows as a block's comment.
 * @param trivia - Whitespace and comments.
 * @returns The comment lines joined by line breaks, `""` when the trivia is only whitespace.
 */
export function commentsOf(trivia: string | undefined): string {
  if (trivia === undefined) {
    return "";
  }

  return trivia
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "")
    .join("\n");
}

/**
 * Writes comment text as trivia that starts a statement on its own line: each line of `comments` becomes a line comment (lines that already open a comment are kept as written), followed by a line break and the statement's indentation.
 * @param comments - The comment text, one comment line per line; `""` for none.
 * @param indent - The indentation of the statement that follows.
 * @param first - Whether the statement is the first thing in the file, which needs no line break before it.
 * @param style - How the language writes line comments.
 * @returns The trivia.
 */
export function commentTrivia(
  comments: string,
  indent: string,
  first: boolean,
  style: Readonly<Pick<CommentStyle, "line" | "opens">>,
): string {
  const lines = comments
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "")
    .map((line) => (style.opens.test(line) ? line : `${style.line} ${line}`));
  const opening = first ? "" : "\n";
  if (lines.length === 0) {
    return `${opening}${indent}`;
  }

  return `${opening}${lines.map((line) => `${indent}${line}\n`).join("")}${indent}`;
}
