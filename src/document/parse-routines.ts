import { KIND_FORMS, SCALARS, annotated } from "./routine-annotations.ts";
import { expression } from "./parse-expressions.ts";
import { withTrivia } from "./parse-site.ts";
import { readBody } from "./parse-statements.ts";
import type { ParseContext } from "./parse-context.ts";
import type { Reading, Request } from "./parse-site.ts";
import type { Block, Range, Stmt } from "./parse-syntax.ts";
import type { Routine, RoutineParameter } from "./schema.ts";
import type { Expression, Statement } from "./schema-nodes.ts";

/**
 * Reads the type a parameter is annotated with.
 * @param context - The parse.
 * @param at - Where the parameter is.
 * @param name - The parameter's id.
 * @param annotation - The annotation's text, or `undefined` when there is none.
 * @returns The parameter.
 * @throws Rejection when the annotation is not one the dialect writes.
 */
function parameterOf(
  context: ParseContext,
  at: Range,
  name: string,
  annotation: string | undefined,
): RoutineParameter {
  const held = annotated(context.language, annotation, context.kindVariables);
  if (held === undefined || held === "condition") {
    const scalars = SCALARS[context.language];

    return context.reject(
      at,
      annotation === undefined
        ? `the parameter ${name} with no type`
        : `the type ${annotation} of the parameter ${name}`,
      `a routine's parameter is annotated ${scalars.number} for a number, ${scalars.numbers} for a list of numbers, ${KIND_FORMS[context.language]}`,
    );
  }

  return typeof held === "string" ? { name, t: held } : { ...held, name };
}

/**
 * Splits the value a function ends with from the statements before it.
 * @param context - The parse.
 * @param block - The function's block.
 * @param what - What the function is, for the message.
 * @returns The block without its last statement, and the value that statement returns.
 * @throws Rejection when the block does not end with a return of a value.
 */
export function splitReturn(
  context: ParseContext,
  block: Block,
  what: string,
): { readonly rest: Block; readonly returned: Stmt & { readonly t: "return" } } {
  const last = block.items.at(-1);
  if (last?.t !== "return" || last.value === undefined) {
    return context.reject(
      last ?? { from: block.open, to: block.open },
      `${what} that does not end with a return of its value`,
      `${what} ends with return and the value it gives`,
    );
  }

  return {
    rest: {
      ...block,
      close: block.column === undefined ? last.from : block.close,
      items: block.items.slice(0, -1),
    },
    returned: last,
  };
}

/**
 * Reads the statements before a returned value, and the value.
 * @param context - The parse.
 * @param block - The function's block, which ends with a return.
 * @param path - The path of the declaration that holds the body and the result.
 * @param what - What the function is, for the message.
 * @returns The body, the result and where they end.
 */
export function readReturning(
  context: ParseContext,
  block: Block,
  path: readonly (number | string)[],
  what: string,
): { readonly body: Statement[]; readonly e: Expression; readonly end: number } {
  const { rest, returned } = splitReturn(context, block, what);
  const read = readBody(context, rest, [...path, "body"], returned.from);
  const value = returned.value;
  if (value === undefined) {
    throw new Error("a returned value was checked");
  }

  return { body: read.body, e: expression(context, value, [...path, "e"]), end: returned.to };
}

/**
 * Reads a reporter or a procedure.
 * @param request - The declaration.
 * @returns The routine.
 * @throws Rejection when it is not the dialect's.
 */
export function routine(request: Request): Reading {
  const { context, path, program, site } = request;
  const { definition } = site;
  if (definition === undefined) {
    throw new Error("a routine is a function definition");
  }
  const id = context.identifier(site, definition.name);
  const scalars = SCALARS[context.language];
  const params = definition.params.map((printed, index) =>
    parameterOf(context, site, context.identifier(site, printed), definition.types[index]),
  );
  const gives = annotated(context.language, definition.returns, context.kindVariables);
  if (gives === undefined && definition.returns !== scalars.procedure) {
    return context.reject(
      site,
      definition.returns === undefined
        ? `the routine ${id} with no result type`
        : `the result type ${definition.returns} of the routine ${id}`,
      `a routine's result is annotated ${scalars.procedure} for a procedure and, for a reporter, ${scalars.number} for a number, ${scalars.condition} for a condition, ${scalars.numbers} for a list of numbers, ${KIND_FORMS[context.language]}`,
    );
  }
  let node: Routine | undefined;
  let end = definition.to;
  context.kinds.scoped(() => {
    for (const param of params) {
      context.kinds.bind(param.name, "kind" in param ? param.kind : undefined);
    }
    if (gives === undefined) {
      const read = readBody(context, definition.body, [...path, "body"], request.next);
      node = { body: read.body, id, params, t: "procedure" };
      end = Math.max(read.end, definition.to);
    } else {
      const read = readReturning(context, definition.body, path, `the reporter ${id}`);
      node = {
        body: read.body,
        e: read.e,
        gives,
        id,
        params,
        t: "reporter",
      };
      end = Math.max(read.end, definition.to);
    }
  });
  const read = node;
  if (read === undefined) {
    throw new Error("a routine was read");
  }

  return {
    commit: (trivia) => {
      program.routines.push(withTrivia(read, trivia));
    },
    end,
    head: definition.body.open,
  };
}
