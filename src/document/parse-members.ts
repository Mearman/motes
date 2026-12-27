import { RESERVED_FIELD_NAMES } from "./identifiers.ts";
import { expression } from "./parse-expressions.ts";
import type { DocumentPath } from "./diagnostics.ts";
import type { ParseContext } from "./parse-context.ts";
import type { Expr } from "./parse-syntax.ts";
import type { Expression } from "./schema-nodes.ts";

/**
 * Reads a member of a value written without a call: a parameter's or a constant's value, a mote's position, slot or field, or in Python the patch under a mote.
 * @param context - The parse.
 * @param node - The member read.
 * @param path - Its path.
 * @returns The expression.
 * @throws Rejection for a method of the model API read without a call, or the patch under a mote read as a member in TypeScript.
 */
export function memberRead(
  context: ParseContext,
  node: Expr & { readonly t: "member" },
  path: DocumentPath,
): Expression {
  const { object, property } = node;
  if (object.t === "name" && property === "value") {
    const parameter = context.parameterVariables.get(object.name);
    if (parameter !== undefined) {
      return { k: "param", name: parameter };
    }
    const constant = context.constantVariables.get(object.name);
    if (constant !== undefined) {
      return { k: "const", name: constant };
    }
  }
  if (property !== "cell" && property !== "slot" && RESERVED_FIELD_NAMES.includes(property)) {
    return context.reject(
      node,
      `the member ${property} read without a call`,
      `${property} is a method of the model API; call it, as in ${property}()`,
    );
  }
  const mote = expression(context, object, [...path, "mote"]);
  if (property === "position") {
    return { k: "at", mote };
  }
  if (property === "slot") {
    return { k: "slot", mote };
  }
  if (property === "cell") {
    return context.language === "typescript"
      ? context.reject(
          node,
          "the member cell",
          "the patch under a mote is written patches.at(cellIndex(mote)) in TypeScript, so that it has the patches kind's fields in its type",
        )
      : { k: "cell", mote };
  }

  return { field: property, k: "of", mote };
}
