import { expression } from "./parse-expressions.ts";
import { withTrivia } from "./parse-site.ts";
import { readBody } from "./parse-statements.ts";
import { EMPTY_LIST_TYPE } from "./print-context.ts";
import type { ParseContext } from "./parse-context.ts";
import type { Reading, Request } from "./parse-site.ts";
import type { Block, Range, Stmt } from "./parse-syntax.ts";
import type { Routine, RoutineParameter } from "./schema.ts";
import type { Expression, Statement } from "./schema-nodes.ts";

const TYPESCRIPT_MOTE = /^ReturnType<typeof ([A-Za-z_][A-Za-z0-9_]*)\.at>$/u;

/** What a routine's parameter or result is annotated with in each language. */
const SCALARS = {
  python: {
    condition: "bool",
    number: "float",
    numbers: EMPTY_LIST_TYPE.python,
    procedure: "None",
  },
  typescript: {
    condition: "boolean",
    number: "number",
    numbers: EMPTY_LIST_TYPE.typescript,
    procedure: "void",
  },
} as const;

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
  const scalars = SCALARS[context.language];
  if (annotation === scalars.number) {
    return { name, t: "number" };
  }
  if (annotation === scalars.numbers) {
    return { name, t: "numbers" };
  }
  const variable =
    context.language === "python" ? annotation : TYPESCRIPT_MOTE.exec(annotation ?? "")?.[1];
  const kind = variable === undefined ? undefined : context.kindVariables.get(variable);
  if (kind === undefined) {
    return context.reject(
      at,
      annotation === undefined
        ? `the parameter ${name} with no type`
        : `the type ${annotation} of the parameter ${name}`,
      `a routine's parameter is annotated ${scalars.number} for a number, ${scalars.numbers} for a list of numbers, or ${context.language === "python" ? "the kind's variable" : "ReturnType<typeof kind.at>"} for a mote of a kind`,
    );
  }

  return { kind, name, t: "mote" };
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
  const kind = definition.returns;
  if (kind !== scalars.number && kind !== scalars.condition && kind !== scalars.procedure) {
    return context.reject(
      site,
      `the routine ${id} with no result type`,
      `a routine's result is annotated ${scalars.number} for a reporter of a number, ${scalars.condition} for a reporter of a condition, or ${scalars.procedure} for a procedure`,
    );
  }
  let node: Routine | undefined;
  let end = definition.to;
  context.kinds.scoped(() => {
    for (const param of params) {
      context.kinds.bind(param.name, param.t === "mote" ? param.kind : undefined);
    }
    if (kind === scalars.procedure) {
      const read = readBody(context, definition.body, [...path, "body"], request.next);
      node = { body: read.body, id, params, t: "procedure" };
      end = Math.max(read.end, definition.to);
    } else {
      const read = readReturning(context, definition.body, path, `the reporter ${id}`);
      node = {
        body: read.body,
        e: read.e,
        gives: kind === scalars.number ? "number" : "condition",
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
