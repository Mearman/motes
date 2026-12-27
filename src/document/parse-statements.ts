import {
  Args,
  expression,
  fieldReference,
  refuseUnsupportedArguments,
  unsupportedReason,
} from "./parse-expressions.ts";
import { literalNumber } from "./parse-literals.ts";
import { triviaOf } from "./parse-trivia.ts";
import { EMPTY_LIST_TYPE, mayDraw, isEmptyList } from "./print-context.ts";
import { PEN_ARITY, penStatement } from "./parse-pen.ts";
import { spell, unspell } from "./print-api.ts";
import type { DocumentPath } from "./diagnostics.ts";
import type { ParseContext } from "./parse-context.ts";
import type { Block, Expr, Range, Stmt } from "./parse-syntax.ts";
import type { Expression, Statement, StatementKind } from "./schema-nodes.ts";

/** Two lines of a program that make one statement: a value held in a temporary and a write through it, which is how the printers write a change of a mote that is drawn at random. */
interface Fused extends Range {
  /** The call that writes. */
  readonly call: Expr & { readonly t: "call" };
  /** Where the first line ends. */
  readonly head: number;
  /** The expression the temporary holds. */
  readonly mote: Expr;
  /** The temporary's name. */
  readonly temporary: string;
  /** Marks the pair. */
  readonly t: "fused";
}

type Item = Fused | Stmt;

/** What reading a body gives: its statements and the offset its last statement or comment ends at. */
export interface Body {
  /** The statements, comments that stand alone among them. */
  readonly body: Statement[];
  /** Where the body ends in the text. */
  readonly end: number;
}

const TEMPORARY = /^_target\d+$/u;
const SPAWN_ARGUMENTS = 3;
const TRANSFER_ARGUMENTS = 4;
const FOCUS_ARGUMENTS = 3;
const WATERMARK_ARGUMENTS = 3;

/** How a program writes each kind of statement, one entry per kind the schema defines: a method of a mote or a function of the model API, or the language's own syntax. A change is a set whose value adds to the field being set. */
export const STATEMENT_FORMS: Readonly<Record<StatementKind, "call" | "method" | "syntax">> = {
  append: "syntax",
  assign: "syntax",
  break: "syntax",
  bump: "syntax",
  change: "syntax",
  clearDrawing: "method",
  comment: "syntax",
  continue: "syntax",
  die: "method",
  each: "syntax",
  emit: "call",
  focus: "call",
  if: "syntax",
  invoke: "call",
  let: "syntax",
  move: "method",
  penColour: "method",
  penDown: "method",
  penUp: "method",
  penWidth: "method",
  repeat: "syntax",
  repeatUntil: "syntax",
  set: "method",
  setItem: "syntax",
  spawn: "call",
  stop: "syntax",
  transfer: "call",
  watermark: "call",
};

/** The members of a signal in the order its call names them. */
const EMISSION = ["channel", "kind", "source", "target", "arrives", "value"] as const;

function squash(context: ParseContext, node: Range): string {
  return context.text.slice(node.from, node.to).replaceAll(/\s+/gu, "");
}

function fuse(items: readonly Stmt[]): Item[] {
  const found: Item[] = [];
  for (let index = 0; index < items.length; index += 1) {
    const first = items[index];
    const second = items[index + 1];
    const named =
      first?.t === "declaration"
        ? { mote: first.value, name: first.name }
        : first?.t === "assignment" && first.operator === "=" && first.target.t === "name"
          ? { mote: first.value, name: first.target.name }
          : undefined;
    if (
      first !== undefined &&
      named?.mote !== undefined &&
      TEMPORARY.test(named.name) &&
      second?.t === "expression" &&
      second.expr.t === "call" &&
      second.expr.callee.t === "member" &&
      second.expr.callee.property === "set" &&
      second.expr.callee.object.t === "name" &&
      second.expr.callee.object.name === named.name
    ) {
      found.push({
        call: second.expr,
        from: first.from,
        head: first.to,
        mote: named.mote,
        t: "fused",
        temporary: named.name,
        to: second.to,
      });
      index += 1;
    } else if (first !== undefined) {
      found.push(first);
    }
  }

  return found;
}

/**
 * Reads the statements of a block, with the comments and blank lines between them.
 * @param context - The parse.
 * @param block - The block.
 * @param path - The path of the array of statements in the document.
 * @param limit - Where the block's region ends: for an indented block, where the statement after it starts.
 * @returns The statements and where they end.
 * @throws Rejection when a statement is outside the dialect.
 */
export function readBody(
  context: ParseContext,
  block: Block,
  path: DocumentPath,
  limit: number,
): Body {
  const [only] = block.items;
  const items = block.items.length === 1 && only?.t === "pass" ? [] : fuse(block.items);
  const body: Statement[] = [];
  let cursor = block.open;
  let end = block.open;
  items.forEach((item, index) => {
    const lead = context.layout.leading(cursor, item, "strict", index === 0);
    for (const alone of lead.standalone) {
      const at = [...path, body.length];
      context.span(alone.comment, at);
      body.push({
        k: "comment",
        text: alone.comment.text,
        ...(alone.blank > 0 ? { trivia: { b: alone.blank } } : {}),
      });
    }
    const here = [...path, body.length];
    const next = items[index + 1]?.from ?? limit;
    const read = statement(context, item, here, next);
    const trailing = context.layout.trailing(item.head);
    const trivia = triviaOf(context, here, { above: lead.above, blank: lead.blank, trailing });
    body.push(trivia === undefined ? read.statement : { ...read.statement, trivia });
    cursor = Math.max(item.to, read.end);
    context.span({ from: item.from, to: cursor }, here);
    end = trailing !== undefined && trailing.from >= cursor ? trailing.to : cursor;
  });
  const closing = context.layout.closing(
    cursor,
    block.column === undefined ? block.close : limit,
    block.column,
  );
  for (const alone of closing) {
    const at = [...path, body.length];
    context.span(alone.comment, at);
    body.push({
      k: "comment",
      text: alone.comment.text,
      ...(alone.blank > 0 ? { trivia: { b: alone.blank } } : {}),
    });
    end = alone.comment.to;
  }

  return { body, end };
}

function localName(context: ParseContext, target: Expr): string {
  if (target.t !== "name") {
    return context.reject(
      target,
      "an assignment to something that is not a local",
      "only a local variable is assigned; write a field of a mote with .set(kind.field, value)",
    );
  }

  return context.identifier(target, target.name);
}

function declare(context: ParseContext, name: string, value: Expression): void {
  context.kinds.bind(name, context.kinds.moteKind(value));
}

/**
 * Checks the annotation of a local, which the dialect writes on a local that starts as an empty list and nowhere else, since a list's elements cannot be read from nothing.
 * @param context - The parse.
 * @param at - The statement.
 * @param annotation - The annotation's text, or `undefined` when there is none.
 * @param value - What the local starts as.
 * @throws Rejection when the annotation is not the list type, or the local does not start empty.
 */
function checkAnnotation(
  context: ParseContext,
  at: Range,
  annotation: string | undefined,
  value: Expression,
): void {
  if (annotation === undefined) {
    return;
  }
  const expected = EMPTY_LIST_TYPE[context.language];
  if (annotation !== expected) {
    context.reject(
      at,
      `the type ${annotation} of a local`,
      `a local is annotated only when it starts as an empty list, with ${expected}`,
    );
  }
  if (!isEmptyList(value)) {
    context.reject(
      at,
      "an annotation on a local that does not start as an empty list",
      `a local is annotated only when it starts as an empty list: its type is read from its value otherwise, so remove ${expected}`,
    );
  }
}

interface Read {
  readonly end: number;
  readonly statement: Statement;
}

function assignment(
  context: ParseContext,
  item: Stmt & { readonly t: "assignment" },
  path: DocumentPath,
): Read {
  const local = localName(context, item.target);
  const end = item.to;
  const done = (written: Statement): Read => ({ end, statement: written });
  if (item.operator === "+=") {
    if (!context.kinds.declared(local)) {
      return context.reject(
        item.target,
        `an update of the undeclared name ${local}`,
        `${local} is not declared; declare it first with ${context.language === "python" ? "an assignment" : "let"}`,
      );
    }

    return done({
      k: "bump",
      name: local,
      value: expression(context, item.value, [...path, "value"]),
    });
  }
  if (item.operator !== "=") {
    return context.reject(
      item,
      `the update ${item.operator}`,
      `the update ${item.operator} is not part of the motes dialect; only += is, and ${local} = ${local} ${item.operator.slice(0, -1)} value says the rest`,
    );
  }
  if (item.annotation !== undefined && context.kinds.declared(local)) {
    return context.reject(
      item.target,
      `an annotation on the declared name ${local}`,
      `${local} is declared already, and a local is annotated only where it is declared`,
    );
  }
  if (context.kinds.declared(local)) {
    const listed = listWrite(context, item.value, local, path);
    if (listed !== undefined) {
      return done(listed);
    }
  }
  const value = expression(context, item.value, [...path, "value"]);
  if (context.kinds.declared(local)) {
    return done({ k: "assign", name: local, value });
  }
  if (context.language === "typescript") {
    return context.reject(
      item.target,
      `an assignment to the undeclared name ${local}`,
      `${local} is not declared; declare it with let before assigning to it`,
    );
  }
  checkNotShadowing(context, item.target, local);
  checkAnnotation(context, item, item.annotation, value);
  declare(context, local, value);

  return done({ k: "let", name: local, value });
}

/** The statement that gives a local a list with an element added or replaced, written `l = withAppended(l, v)` or `l = withItemAt(l, i, v)`; `undefined` for any other value. */
function listWrite(
  context: ParseContext,
  value: Expr,
  local: string,
  path: DocumentPath,
): Statement | undefined {
  if (value.t !== "call" || value.callee.t !== "name") {
    return undefined;
  }
  const member = context.member(value.callee.name);
  const [list, ...rest] = value.args.map((argument) => argument.value);
  if (member !== "withAppended" && member !== "withItemAt") {
    return undefined;
  }
  if (!context.imported.has(member)) {
    return context.reject(
      value.callee,
      `${value.callee.name} without an import`,
      `${value.callee.name} is a function of the model API; import it before using it`,
    );
  }
  const count = member === "withAppended" ? 1 : 2;
  if (list?.t !== "name" || list.name !== local || rest.length !== count) {
    return context.reject(
      value,
      `a call of ${value.callee.name} that does not update the list it is given`,
      `${value.callee.name} is written as a statement that gives a list back to itself: ${local} = ${value.callee.name}(${local}, ${member === "withAppended" ? "value" : "index, value"})`,
    );
  }
  const [first, second] = rest;
  if (first === undefined) {
    throw new Error("a list write has an operand");
  }
  if (member === "withAppended") {
    return { k: "append", name: local, value: expression(context, first, [...path, "value"]) };
  }
  if (second === undefined) {
    throw new Error("a list write has two operands");
  }

  return {
    index: expression(context, first, [...path, "index"]),
    k: "setItem",
    name: local,
    value: expression(context, second, [...path, "value"]),
  };
}

function checkNotShadowing(context: ParseContext, at: Range, local: string): void {
  if (
    [
      ...context.parameterVariables.values(),
      ...context.constantVariables.values(),
      ...context.kindsById.keys(),
    ].includes(local)
  ) {
    context.reject(
      at,
      `a local named ${local}`,
      `${local} is the name of a parameter, a constant or a kind; a local needs a name of its own`,
    );
  }
}

function writeThrough(
  context: ParseContext,
  node: Expr & { readonly t: "call" },
  parts: { readonly mote: Expr; readonly subject: string },
  path: DocumentPath,
): Read {
  const [target, written] = node.args;
  if (node.args.length !== 2 || target === undefined || written === undefined) {
    return context.reject(node, "a call of set", "set takes a field reference and a value");
  }
  const reference = fieldReference(context, target.value);
  const args = new Args({ context, node, path }, [written.value], parts.mote);
  const mote = args.receiver("mote");
  const expected = context.kinds.moteKind(mote);
  if (expected !== undefined && expected !== reference.kind) {
    return context.reject(
      target,
      `a field of the wrong kind`,
      `this mote is a ${expected}, so its field is written ${expected}.${reference.field}, not ${reference.kind}.${reference.field}`,
    );
  }
  const value = written.value;
  const adds =
    value.t === "binary" &&
    value.operator === "+" &&
    value.left.t === "member" &&
    value.left.property === reference.field &&
    (TEMPORARY.test(parts.subject) || !mayDraw(mote)) &&
    squash(context, value.left.object) === parts.subject;
  if (adds) {
    return {
      end: node.to,
      statement: {
        field: reference.field,
        k: "change",
        mote,
        value: expression(context, value.right, [...path, "value"]),
      },
    };
  }

  return {
    end: node.to,
    statement: {
      field: reference.field,
      k: "set",
      mote,
      value: args.expression(0, "value"),
    },
  };
}

function call(context: ParseContext, node: Expr, path: DocumentPath): Read {
  if (node.t === "unsupported") {
    return context.reject(node, node.construct, unsupportedReason(node.construct));
  }
  if (node.t !== "call") {
    return context.reject(
      node,
      "an expression with no effect",
      "an expression on its own does nothing; a statement is an assignment, a call that writes (set, die, moveTo, spawn, transfer), an if or a loop",
    );
  }
  const { callee } = node;
  const end = node.to;
  refuseUnsupportedArguments(context, node);
  const args = node.args.map((argument) => argument.value);
  if (callee.t === "member") {
    const method = unspell(callee.property, context.language);
    if (method === "set") {
      return writeThrough(
        context,
        node,
        { mote: callee.object, subject: squash(context, callee.object) },
        path,
      );
    }
    if (method === "die" && args.length === 0) {
      return {
        end,
        statement: {
          k: "die",
          mote: new Args({ context, node, path }, [], callee.object).receiver("mote"),
        },
      };
    }
    const arity = PEN_ARITY.get(method);
    if (arity !== undefined) {
      if (args.length !== arity) {
        return context.reject(
          node,
          `the call ${callee.property}(...)`,
          `${callee.property} takes ${arity === 0 ? "no arguments" : "one argument"}`,
        );
      }

      return {
        end,
        statement: penStatement(new Args({ context, node, path }, args, callee.object), method),
      };
    }
    if (
      method === "moveTo" &&
      callee.object.t === "name" &&
      callee.object.name === "me" &&
      args.length === 1
    ) {
      return {
        end,
        statement: { k: "move", to: new Args({ context, node, path }, args).expression(0, "to") },
      };
    }

    return context.reject(
      node,
      `the call ${callee.property}(...)`,
      `${callee.property} is not a statement of the motes dialect; the writes are set, die, ${spell("moveTo", context.language)} and the pen's ${[...PEN_ARITY.keys()].map((name) => spell(name, context.language)).join(", ")} on a mote`,
    );
  }
  if (callee.t === "name") {
    const routine = context.routineNamed(callee.name);
    if (routine !== undefined) {
      return {
        end,
        statement: {
          args: node.args.map((argument, index) =>
            expression(context, argument.value, [...path, "args", index]),
          ),
          k: "invoke",
          name: routine,
        },
      };
    }
    const member = context.member(callee.name);
    if (member === "emit" || member === "focus" || member === "watermark") {
      return signalCall(context, { member, node, path });
    }
    if (member === "spawn" || member === "transfer") {
      if (!context.imported.has(member)) {
        return context.reject(
          callee,
          `${member} without an import`,
          `${member} is a function of the model API; import it before using it`,
        );
      }
      const a = new Args({ context, node, path }, args);
      if (member === "spawn" && args.length === SPAWN_ARGUMENTS) {
        return {
          end,
          statement: {
            at: a.expression(2, "at"),
            fields: a.fieldValues(1, "fields"),
            k: "spawn",
            kind: a.kind(0),
          },
        };
      }
      if (member === "transfer" && args.length === TRANSFER_ARGUMENTS) {
        const { field, kind } = a.reference(0);

        return {
          end,
          statement: {
            amount: a.expression(TRANSFER_ARGUMENTS - 1, "amount"),
            field,
            from: a.expression(1, "from"),
            k: "transfer",
            kind,
            to: a.expression(2, "to"),
          },
        };
      }

      return context.reject(
        node,
        `a call of ${member} with ${String(args.length)} arguments`,
        member === "spawn"
          ? "spawn takes a kind, the fields as an object, and a position"
          : "transfer takes a field reference, the mote it leaves, the mote it reaches and the amount",
      );
    }
  }

  return context.reject(
    node,
    "a call of a function outside the dialect",
    `${context.text.slice(callee.from, callee.to)}(...) is not a statement of the motes dialect; a statement is an assignment, a call that writes (set, die, ${context.language === "python" ? "move_to" : "moveTo"}, spawn, transfer), an if or a loop`,
  );
}

/**
 * Reads a call of `emit`, `focus` or `watermark`: a signal's members as one object in TypeScript and as keyword arguments in Python, a focus region's number, centre and radius, and a watermark's kind, cell and tick.
 * @param context - The parse.
 * @param request - The member called, the call and its path.
 * @returns The statement.
 * @throws Rejection when the member is not imported or the arguments are not of its form.
 */
function signalCall(
  context: ParseContext,
  request: Readonly<{
    member: "emit" | "focus" | "watermark";
    node: Expr & { readonly t: "call" };
    path: DocumentPath;
  }>,
): Read {
  const { member, node, path } = request;
  const end = node.to;
  if (!context.imported.has(member)) {
    return context.reject(
      node.callee,
      `${member} without an import`,
      `${member} is a function of the model API; import it before using it`,
    );
  }
  const args = node.args.map((argument) => argument.value);
  const a = new Args({ context, node, path }, args);
  if (member === "focus" && args.length === FOCUS_ARGUMENTS) {
    return {
      end,
      statement: {
        at: a.expression(1, "at"),
        id: a.expression(0, "id"),
        k: "focus",
        radius: a.expression(2, "radius"),
      },
    };
  }
  if (member === "watermark" && args.length === WATERMARK_ARGUMENTS) {
    return {
      end,
      statement: {
        cell: a.expression(1, "cell"),
        k: "watermark",
        kind: a.kind(0),
        tick: a.expression(2, "tick"),
      },
    };
  }
  if (member === "emit") {
    const [object] = args;
    const entries =
      context.language === "python"
        ? node.args.map((argument) => ({
            key: argument.name,
            range: argument,
            value: argument.value,
          }))
        : object?.t === "object" && args.length === 1
          ? object.entries.map((entry) => ({ key: entry.key, range: entry, value: entry.value }))
          : [];
    if (
      entries.length === EMISSION.length &&
      entries.every((entry, index) => entry.key === EMISSION[index])
    ) {
      const read = (key: (typeof EMISSION)[number]): Expression => {
        const entry = entries[EMISSION.indexOf(key)];
        if (entry === undefined) {
          throw new Error("a signal has each of its members once they are checked");
        }

        return expression(context, entry.value, [...path, key]);
      };

      return {
        end,
        statement: {
          arrives: read("arrives"),
          channel: read("channel"),
          k: "emit",
          kind: read("kind"),
          source: read("source"),
          target: read("target"),
          value: read("value"),
        },
      };
    }
  }

  return context.reject(
    node,
    `a call of ${member} of this form`,
    member === "emit"
      ? `emit takes a signal's ${EMISSION.join(", ")}, in that order, ${context.language === "python" ? "as keyword arguments" : "as one object"}`
      : member === "focus"
        ? "focus takes a region's number, its centre cell and its radius"
        : "watermark takes a kind of the tier, a cell and a tick",
  );
}

function ifStatement(
  context: ParseContext,
  item: Stmt & { readonly t: "if" },
  path: DocumentPath,
  next: number,
): Read {
  let end = item.to;
  const clauses = item.clauses.map((clause, index) => {
    const at = [...path, "clauses", index];
    const when = expression(context, clause.when, [...at, "when"]);
    let body: Statement[] = [];
    context.kinds.scoped(() => {
      const after = item.clauses[index + 1]?.when.from ?? item.otherwise?.open ?? next;
      const read = readBody(context, clause.body, [...at, "body"], after);
      body = read.body;
      end = Math.max(end, read.end);
    });

    return { body, when };
  });
  let otherwise: Statement[] = [];
  if (item.otherwise !== undefined) {
    const block = item.otherwise;
    context.kinds.scoped(() => {
      const read = readBody(context, block, [...path, "otherwise"], next);
      otherwise = read.body;
      end = Math.max(end, read.end);
    });
  }

  return { end, statement: { clauses, k: "if", otherwise } };
}

function loop(
  context: ParseContext,
  item: Stmt & { readonly t: "for" },
  path: DocumentPath,
  next: number,
): Read {
  if (item.variable === undefined || item.iterable === undefined) {
    return context.reject(
      item,
      "a loop of this form",
      "a loop is written for (const v of list) or for v in list",
    );
  }
  const variable = context.identifier(item, item.variable);
  const { iterable } = item;
  const rangeName = context.language === "python" ? "upto" : "range";
  let read: Body = { body: [], end: item.to };
  if (iterable.t === "call" && iterable.callee.t === "name" && iterable.callee.name === rangeName) {
    const [count, ...rest] = iterable.args;
    if (count === undefined || rest.length > 0 || count.name !== undefined) {
      return context.reject(
        iterable,
        `a call of ${rangeName}`,
        `${rangeName} takes the count of the repeat`,
      );
    }
    const amount = expression(context, count.value, [...path, "count"]);
    context.kinds.scoped(() => {
      context.kinds.bind(variable, undefined);
      read = readBody(context, item.body, [...path, "body"], next);
    });

    return {
      end: read.end,
      statement: { body: read.body, count: amount, k: "repeat", var: variable },
    };
  }
  if (
    iterable.t === "call" &&
    iterable.callee.t === "name" &&
    context.member(iterable.callee.name) === "attempts"
  ) {
    return repeatUntil(context, item, path, next);
  }
  const list = expression(context, iterable, [...path, "list"]);
  context.kinds.scoped(() => {
    context.kinds.bind(variable, context.kinds.moteKind(list));
    read = readBody(context, item.body, [...path, "body"], next);
  });

  return { end: read.end, statement: { body: read.body, k: "each", list, var: variable } };
}

/**
 * Reads a loop that repeats until a condition holds: `for (const v of attempts(limit, () => condition))` in TypeScript and `for v in attempts(limit, lambda: condition)` in Python.
 * @param context - The parse.
 * @param item - The loop.
 * @param path - The loop's path in the document.
 * @param next - Where the statement after the loop starts.
 * @returns The statement and where it ends.
 * @throws Rejection when the call is not of that form.
 */
function repeatUntil(
  context: ParseContext,
  item: Stmt & { readonly t: "for" },
  path: DocumentPath,
  next: number,
): Read {
  const { iterable } = item;
  if (iterable?.t !== "call" || item.variable === undefined) {
    throw new Error("a loop of attempts has a call to read and a variable");
  }
  const variable = context.identifier(item, item.variable);
  const [limit, until, ...rest] = iterable.args;
  const test = until?.value;
  if (
    limit === undefined ||
    limit.name !== undefined ||
    until === undefined ||
    until.name !== undefined ||
    rest.length > 0 ||
    test?.t !== "function" ||
    test.params.length > 0 ||
    test.result === undefined
  ) {
    return context.reject(
      iterable,
      "a call of attempts",
      context.language === "python"
        ? "a loop that repeats until a condition holds is for v in attempts(limit, lambda: condition)"
        : "a loop that repeats until a condition holds is for (const v of attempts(limit, () => condition))",
    );
  }
  const count = literalNumber(context, limit.value);
  const condition = expression(context, test.result, [...path, "until"]);
  let read: Body = { body: [], end: item.to };
  context.kinds.scoped(() => {
    context.kinds.bind(variable, undefined);
    read = readBody(context, item.body, [...path, "body"], next);
  });

  return {
    end: read.end,
    statement: { body: read.body, k: "repeatUntil", limit: count, until: condition, var: variable },
  };
}

function refuse(context: ParseContext, item: Item): never {
  if (item.t === "pass") {
    return context.reject(
      item,
      "pass among other statements",
      "pass stands only for an empty block; leave it out where there are statements",
    );
  }
  if (item.t === "definition") {
    return context.reject(
      item,
      "a function definition inside a block",
      "a routine is defined at the top of a program, between the kinds and the setup, and not inside another block",
    );
  }
  if (item.t === "return") {
    return context.reject(
      item,
      "return",
      "return gives the value at the end of a metric or a reporter, and a bare return stops a rule, the setup or a procedure; a block holds assignments, calls that write, ifs, loops over a list or a count, break, continue and return",
    );
  }
  if (item.t === "unsupported") {
    return context.reject(
      item,
      item.construct,
      `${item.construct} is not part of the motes dialect; a block holds assignments, calls that write, ifs and loops over a list or a count`,
    );
  }

  return context.reject(
    item,
    "a statement of this kind",
    "this statement is not part of the motes dialect inside a rule or the setup",
  );
}

/**
 * Reads one statement.
 * @param context - The parse.
 * @param item - The statement, or two lines that make one.
 * @param path - The statement's path in the document.
 * @param next - Where the statement after it starts, or the end of its block's region.
 * @returns The statement and where it ends in the text.
 * @throws Rejection when it is outside the dialect.
 */
function statement(context: ParseContext, item: Item, path: DocumentPath, next: number): Read {
  switch (item.t) {
    case "fused":
      return writeThrough(context, item.call, { mote: item.mote, subject: item.temporary }, path);
    case "expression":
      return call(context, item.expr, path);
    case "declaration": {
      if (item.keyword !== "let" || item.value === undefined) {
        return context.reject(
          item,
          `a declaration with ${item.keyword}`,
          "a local is declared with let and a value",
        );
      }
      const local = context.identifier(item.nameRange, item.name);
      checkNotShadowing(context, item.nameRange, local);
      const value = expression(context, item.value, [...path, "value"]);
      checkAnnotation(context, item, item.annotation, value);
      declare(context, local, value);

      return { end: item.to, statement: { k: "let", name: local, value } };
    }
    case "assignment":
      return assignment(context, item, path);
    case "if":
      return ifStatement(context, item, path, next);
    case "for":
      return loop(context, item, path, next);
    case "break":
    case "continue":
      return { end: item.to, statement: { k: item.t } };
    case "return":
      return item.value === undefined
        ? { end: item.to, statement: { k: "stop" } }
        : refuse(context, item);
    case "pass":
    case "unsupported":
    case "definition":
    case "export":
    case "import":
    default:
      return refuse(context, item);
  }
}
