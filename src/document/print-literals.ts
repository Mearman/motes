import type { Language } from "./print-precedence.ts";

const HEXADECIMAL = 16;
const WHOLE = /^-?\d+$/u;

/**
 * A number as an expression. Python prints a whole number as a float literal, so that arithmetic on literals is IEEE arithmetic and never exact integer arithmetic, which would differ from the engine above 2^53.
 * @param value - A finite number.
 * @param language - The language.
 * @returns The literal; `-0` keeps its sign.
 */
export function expressionNumber(value: number, language: Language): string {
  if (Object.is(value, -0)) {
    return language === "python" ? "-0.0" : "-0";
  }
  const text = String(value);

  return language === "python" && WHOLE.test(text) ? `${text}.0` : text;
}

/**
 * A number in a declaration (a default, a range, a field's initial value, a salt), where Python takes a whole number as it is.
 * @param value - A finite number.
 * @returns The literal.
 */
export function declarationNumber(value: number): string {
  return Object.is(value, -0) ? "-0.0" : String(value);
}

/**
 * Text as a string literal, which is valid in both languages: JSON escapes everything either would read as a line break or a quote.
 * @param text - The text.
 * @returns The literal.
 */
export function stringLiteral(text: string): string {
  return JSON.stringify(text);
}

/**
 * A setup block's salt as the lower-case hexadecimal literal both languages print.
 * @param salt - A non-negative integer.
 * @returns The literal.
 */
export function hexSalt(salt: number): string {
  return `0x${salt.toString(HEXADECIMAL)}`;
}
