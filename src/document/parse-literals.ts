import type { ParseContext } from "./parse-context.ts";
import type { Expr } from "./parse-syntax.ts";

const MAX_QUOTED = 40;
const ELLIPSIS = "...";

/**
 * What a piece of source is, for a message.
 * @param context - The parse.
 * @param node - The expression.
 * @returns The text, shortened.
 */
export function describe(context: ParseContext, node: Expr): string {
  const text = context.text.slice(node.from, node.to).replaceAll(/\s+/gu, " ");

  return text.length > MAX_QUOTED
    ? `${text.slice(0, MAX_QUOTED - ELLIPSIS.length)}${ELLIPSIS}`
    : text;
}

const DECIMAL = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/u;

/**
 * The value of a number literal.
 * @param context - The parse.
 * @param node - The literal.
 * @returns The value.
 * @throws Rejection when it is not a finite decimal number.
 */
export function numberValue(context: ParseContext, node: Expr & { readonly t: "number" }): number {
  const value = DECIMAL.test(node.text) ? Number(node.text) : Number.NaN;
  if (!Number.isFinite(value)) {
    return context.reject(
      node,
      `the number ${node.text}`,
      `the number ${node.text} is not part of the motes dialect; write a finite number in decimal, as in 0.5 or 1e-3`,
    );
  }

  return value;
}

/**
 * The value of a number written in a declaration, which may be negative.
 * @param context - The parse.
 * @param node - The expression.
 * @returns The value.
 * @throws Rejection when it is not a number literal.
 */
export function literalNumber(context: ParseContext, node: Expr): number {
  if (node.t === "number") {
    return numberValue(context, node);
  }
  if (node.t === "unary" && node.operator === "-" && node.operand.t === "number") {
    return -numberValue(context, node.operand);
  }

  return context.reject(
    node,
    "something that is not a number",
    `${describe(context, node)} is not a number; a declaration takes a number written out`,
  );
}
