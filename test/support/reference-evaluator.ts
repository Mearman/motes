import type { Expression } from "../../src/document/index.ts";

function asNumber(value: boolean | number): number {
  if (typeof value !== "number") {
    throw new TypeError("a number was expected");
  }

  return value;
}

function asCondition(value: boolean | number): boolean {
  if (typeof value !== "boolean") {
    throw new TypeError("a condition was expected");
  }

  return value;
}

/**
 * The value of a pure expression (numbers, arithmetic, remainder, comparison, `and`, `or`, `not` and conditions) evaluated directly from the tree with JavaScript's own operators, as the reference a printed program is held to.
 * @param node - The expression.
 * @returns The number or condition it gives.
 * @throws Error for a kind of expression that is not pure arithmetic or logic.
 */
export function evaluate(node: Expression): boolean | number {
  if (typeof node === "number") {
    return node;
  }
  if (node.k === "arith") {
    const [a, b] = [asNumber(evaluate(node.a)), asNumber(evaluate(node.b))];
    const results = { "*": a * b, "+": a + b, "-": a - b, "/": a / b };

    return results[node.op];
  }
  if (node.k === "rem") {
    return asNumber(evaluate(node.a)) % asNumber(evaluate(node.b));
  }
  if (node.k === "cmp") {
    const [a, b] = [asNumber(evaluate(node.a)), asNumber(evaluate(node.b))];
    const results = {
      "!=": a !== b,
      "<": a < b,
      "<=": a <= b,
      "==": a === b,
      ">": a > b,
      ">=": a >= b,
    };

    return results[node.op];
  }
  if (node.k === "and") {
    return asCondition(evaluate(node.a)) && asCondition(evaluate(node.b));
  }
  if (node.k === "or") {
    return asCondition(evaluate(node.a)) || asCondition(evaluate(node.b));
  }
  if (node.k === "not") {
    return !asCondition(evaluate(node.a));
  }
  if (node.k === "cond") {
    return asCondition(evaluate(node.when)) ? evaluate(node.then) : evaluate(node.otherwise);
  }

  throw new Error(`${node.k} is not pure arithmetic or logic`);
}
