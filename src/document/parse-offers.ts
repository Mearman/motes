import { CONSTANT_NAME_PATTERN } from "./identifiers.ts";
import { describe } from "./parse-literals.ts";
import { MATH_FUNCTIONS } from "./schema-types.ts";
import type { ParseContext } from "./parse-context.ts";
import type { Expr } from "./parse-syntax.ts";

/** Whether an expression is a number written out, with a minus or without. */
export function isNumberLiteral(node: Expr): boolean {
  return (
    node.t === "number" ||
    (node.t === "unary" && node.operator === "-" && node.operand.t === "number")
  );
}

/** Whether an expression is worked out from others, as a size, a length, an end of a range or a constant may be only inside a function. */
export function isWorkedOut(node: Expr): boolean {
  return ["binary", "call", "conditional", "member", "unary"].includes(node.t);
}

/** The offsets after each name of a parameter or a constant that is read without `.value`. */
function bareReads(context: ParseContext, node: Expr): readonly number[] {
  switch (node.t) {
    case "name":
      return context.parameterVariables.has(node.name) || context.constantVariables.has(node.name)
        ? [node.to]
        : [];
    case "member":
      return node.object.t === "name" ? [] : bareReads(context, node.object);
    case "unary":
      return bareReads(context, node.operand);
    case "binary":
      return [node.left, node.right].flatMap((part) => bareReads(context, part));
    case "conditional":
      return [node.when, node.then, node.otherwise].flatMap((part) => bareReads(context, part));
    case "call":
      return node.args.flatMap((argument) => bareReads(context, argument.value));
    case "boolean":
    case "function":
    case "list":
    case "number":
    case "object":
    case "string":
    case "tuple":
    case "unsupported":
      return [];
    default:
      throw new Error(`Unknown expression ${JSON.stringify(node satisfies never)}`);
  }
}

/**
 * A worked-out value as the function of no arguments the dialect takes in its place: the user's own text, with `.value` added to each parameter and constant read without it.
 * @param context - The parse.
 * @param node - The value.
 * @returns The function's text.
 */
export function asFunction(context: ParseContext, node: Expr): string {
  const cuts = bareReads(context, node);
  const text = [node.from, ...cuts]
    .map((from, index) => context.text.slice(from, cuts[index] ?? node.to))
    .join(".value")
    .replaceAll(/\s+/gu, " ");

  return `${context.language === "python" ? "lambda: " : "() => "}${text}`;
}

/**
 * The parameter or constant an expression is nothing but the value of, which stands bare where a value is worked out when a world is built.
 * @param context - The parse.
 * @param node - The expression.
 * @returns The variable, or `undefined` for any other expression.
 */
export function bareValue(context: ParseContext, node: Expr): string | undefined {
  if (node.t !== "member" || node.property !== "value" || node.object.t !== "name") {
    return undefined;
  }
  const { name } = node.object;

  return context.parameterVariables.has(name) || context.constantVariables.has(name)
    ? name
    : undefined;
}

/** Whether an expression works a number out of numbers, parameters, constants and maths alone, as a constant's value does. */
function isNumeric(context: ParseContext, node: Expr): boolean {
  switch (node.t) {
    case "number":
      return true;
    case "name":
      return context.parameterVariables.has(node.name) || context.constantVariables.has(node.name);
    case "member":
      return bareValue(context, node) !== undefined;
    case "unary":
      return isNumeric(context, node.operand);
    case "binary":
      return isNumeric(context, node.left) && isNumeric(context, node.right);
    case "call": {
      const called = node.callee.t === "name" ? context.member(node.callee.name) : undefined;

      return (
        MATH_FUNCTIONS.some((name) => name === called) &&
        node.args.every((argument) => isNumeric(context, argument.value))
      );
    }
    case "boolean":
    case "conditional":
    case "function":
    case "list":
    case "object":
    case "string":
    case "tuple":
    case "unsupported":
      return false;
    default:
      throw new Error(`Unknown expression ${JSON.stringify(node satisfies never)}`);
  }
}

/**
 * The declaration of a constant that a number bound to a name at the top of a program is written as.
 * @param context - The parse.
 * @param name - The name the number was bound to.
 * @param value - The number, or the expression that works it out.
 * @returns The declaration's text, or `undefined` when the value is no number or the name is not one a constant can have.
 */
export function asConstant(context: ParseContext, name: string, value: Expr): string | undefined {
  if (
    context.modelVariable === undefined ||
    !CONSTANT_NAME_PATTERN.test(name) ||
    !isNumeric(context, value)
  ) {
    return undefined;
  }
  const given =
    isNumberLiteral(value) || value.t === "name"
      ? describe(context, value)
      : (bareValue(context, value) ?? asFunction(context, value));
  const call = `${name} = ${context.modelVariable}.constant("${name}", ${given})`;

  return context.language === "python" ? call : `const ${call};`;
}

/**
 * What to say of a name the program reads above the line that declares it.
 * @param context - The parse.
 * @param node - The name.
 * @returns The reason, or `undefined` when no declaration below binds the name.
 */
export function declaredBelow(
  context: ParseContext,
  node: Expr & { readonly t: "name" },
): string | undefined {
  const line = context.declaredOn.get(node.name);

  return line === undefined || line <= context.layout.lineOf(node.from)
    ? undefined
    : `${node.name} is declared on line ${String(line + 1)}, below this one, and a declaration reads only what is above it; move ${node.name} above this line`;
}

/**
 * Why a name an expression reads stands for nothing there: it is declared on a line below, or nowhere.
 * @param context - The parse.
 * @param node - The name.
 * @returns The reason.
 */
export function undeclared(context: ParseContext, node: Expr & { readonly t: "name" }): string {
  return (
    declaredBelow(context, node) ??
    `${node.name} is not declared; a local is declared with ${context.language === "python" ? "its first assignment" : "let"}, and a parameter, a constant or a kind is declared at the top`
  );
}
