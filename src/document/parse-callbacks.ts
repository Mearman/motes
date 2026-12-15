import { kindNamed, expression } from "./parse-expressions.ts";
import { literalNumber } from "./parse-literals.ts";
import { modelCall, stringOf, tierCall, unbound, withTrivia } from "./parse-site.ts";
import { readReturning } from "./parse-routines.ts";
import { readBody } from "./parse-statements.ts";
import type { ParseContext } from "./parse-context.ts";
import type { Reading, Request } from "./parse-site.ts";
import type { Argument, Expr, Range } from "./parse-syntax.ts";
import type { Metric, Rule, Setup } from "./schema.ts";

const HEXADECIMAL_SALT = /^0[xX][0-9a-fA-F]+$/u;
const HEXADECIMAL = 16;

/**
 * Reads a salt: a whole number, in hexadecimal as the printers write it or in decimal.
 * @param context - The parse.
 * @param node - The number.
 * @returns The salt.
 * @throws Rejection when it is not a number written out.
 */
export function saltOf(context: ParseContext, node: Expr): number {
  return node.t === "number" && HEXADECIMAL_SALT.test(node.text)
    ? Number.parseInt(node.text.slice(2), HEXADECIMAL)
    : literalNumber(context, node);
}

/** What a function-valued declaration is read as: its name for messages, the parameters its function takes, the kind it visits and the member of the declaration its body is, `body` when absent. */
interface Shape {
  readonly params: readonly string[];
  readonly visiting: string | undefined;
  readonly what: string;
  readonly member?: string;
}

/**
 * Reads the body of a declaration's function.
 * @param request - The declaration.
 * @param shape - What the function takes and visits, and where its body goes.
 * @returns The body, where the declaration ends and where its first line's own text ends.
 * @throws Rejection when the declaration has no function of that shape.
 */
export function callbackBody(
  request: Request,
  shape: Shape,
): { body: Rule["body"]; end: number; head: number } {
  const { context, next, path, site } = request;
  const { member = "body", params, visiting, what } = shape;
  const { callback } = site;
  const block = callback?.block;
  if (callback === undefined || block === undefined) {
    return context.reject(
      site,
      `${what} without a body`,
      `${what} takes a function with a block of statements${context.language === "python" ? ", written as a decorated def" : ""}`,
    );
  }
  if (callback.params.join(",") !== params.join(",")) {
    return context.reject(
      site,
      `${what} whose function takes ${callback.params.length === 0 ? "no parameters" : callback.params.join(", ")}`,
      `the function of ${what} takes ${params.length === 0 ? "no parameters" : params.join(", ")}`,
    );
  }
  let read: ReturnType<typeof readBody> = { body: [], end: block.open };
  const run = (): void => {
    read = readBody(context, block, [...path, member], next);
  };
  if (visiting === undefined) {
    context.kinds.scoped(run);
  } else {
    context.kinds.visiting(visiting, run);
  }

  return {
    body: read.body,
    end: Math.max(read.end, site.to),
    head: site.decorator === undefined ? block.open : site.call.to,
  };
}

/**
 * Reads the setup.
 * @param request - The declaration.
 * @returns The setup.
 * @throws Rejection when it is not the dialect's.
 */
export function setup(request: Request): Reading {
  const { context, site, tier } = request;
  tierCall(context, site, "the setup");
  unbound(context, site);
  const [salt, ...rest] = site.args.map((argument) => argument.value);
  if (salt === undefined || rest.length > 0) {
    return context.reject(
      site,
      "a setup of this form",
      "the setup takes its salt, a whole number, and a function",
    );
  }
  const value = saltOf(context, salt);
  const read = callbackBody(request, { params: [], visiting: undefined, what: "the setup" });
  const node: Setup = { body: read.body, salt: value };

  return {
    commit: (trivia) => {
      tier.setup = withTrivia(node, trivia);
    },
    end: read.end,
    head: read.head,
  };
}

/** How often and where a rule runs, as a program states it: its mode, the whole number of ticks it names and the halo of an active rule, each absent when the program names none. */
interface Schedule {
  readonly every: number | undefined;
  readonly halo: number | undefined;
  readonly mode: "sequential" | "synchronous";
}

/**
 * Reads the schedule of a rule: the mode as a string with a `period` keyword in Python, or in TypeScript a string or an object holding `mode` and `period`.
 * @param context - The parse.
 * @param modeNode - The third positional argument.
 * @param keywords - The keyword arguments of the call.
 * @returns The mode and the period, which is absent when none is written.
 * @throws Rejection when the schedule is not of that form.
 */
function schedule(context: ParseContext, modeNode: Expr, keywords: readonly Argument[]): Schedule {
  const wrongForm = (at: Range, what: string): never =>
    context.reject(
      at,
      what,
      context.language === "python"
        ? "a rule's schedule is its mode, synchronous or sequential, and optionally period= a whole number of ticks of at least 1 and halo= a whole number of steps"
        : "a rule's schedule is its mode, synchronous or sequential, or { mode, period, halo } with period a whole number of ticks of at least 1 and halo a whole number of steps, each optional",
    );
  const entries =
    modeNode.t === "object"
      ? modeNode.entries.map((entry) => ({ key: entry.key, value: entry.value }))
      : keywords.map((keyword) => ({ key: keyword.name, value: keyword.value }));
  const modeValue =
    modeNode.t === "object" ? entries.find((entry) => entry.key === "mode")?.value : modeNode;
  const allowed = modeNode.t === "object" ? ["mode", "period", "halo"] : ["period", "halo"];
  const extra = entries.find((entry) => entry.key === undefined || !allowed.includes(entry.key));
  const given = entries.filter((entry) => entry.key === "period");
  const halos = entries.filter((entry) => entry.key === "halo");
  if (modeValue === undefined || extra !== undefined || given.length > 1 || halos.length > 1) {
    return wrongForm(extra?.value ?? modeNode, "a schedule of this form");
  }
  const mode = stringOf(context, modeValue, "a rule's mode");
  if (mode !== "synchronous" && mode !== "sequential") {
    return context.reject(
      modeValue,
      `the mode ${mode}`,
      "a rule's mode is synchronous or sequential",
    );
  }
  const [period] = given;
  const every = period === undefined ? undefined : literalNumber(context, period.value);
  if (every !== undefined && (!Number.isInteger(every) || every < 1)) {
    return wrongForm(period?.value ?? modeNode, `the period ${String(every)}`);
  }
  const [halo] = halos;
  const steps = halo === undefined ? undefined : literalNumber(context, halo.value);
  if (steps !== undefined && (!Number.isInteger(steps) || steps < 0)) {
    return wrongForm(halo?.value ?? modeNode, `the halo ${String(steps)}`);
  }

  return { every, halo: steps, mode };
}

/**
 * Reads a rule.
 * @param request - The declaration.
 * @returns The rule.
 * @throws Rejection when it is not the dialect's.
 */
export function rule(request: Request): Reading {
  const { context, path, site, tier } = request;
  tierCall(context, site, "a rule");
  unbound(context, site);
  const keywords = site.args.filter((argument) => argument.name !== undefined);
  const [nameNode, kindNode, modeNode, ...rest] = site.args
    .filter((argument) => argument.name === undefined)
    .map((argument) => argument.value);
  if (
    nameNode === undefined ||
    kindNode === undefined ||
    modeNode === undefined ||
    rest.length > 0
  ) {
    return context.reject(
      site,
      "a rule of this form",
      "a rule takes its name, the kind it visits and its mode, synchronous or sequential, optionally with a period, and a function",
    );
  }
  const name = stringOf(context, nameNode, "a rule's name");
  const on = kindNamed(context, kindNode);
  const { every, halo, mode } = schedule(context, modeNode, keywords);
  const read = callbackBody(request, { params: ["me"], visiting: on, what: "a rule" });
  const node: Rule = {
    body: read.body,
    ...(every === undefined ? {} : { every }),
    ...(halo === undefined ? {} : { halo }),
    mode: mode === "synchronous" ? "sync" : "seq",
    name,
    on,
  };
  context.span(
    {
      from: site.decorator ?? site.from,
      to: site.decorator === undefined ? read.head : site.call.to,
    },
    [...path, "name"],
  );

  return {
    commit: (trivia) => {
      tier.rules.push(withTrivia(node, trivia));
    },
    end: read.end,
    head: read.head,
  };
}

/**
 * Reads a metric.
 * @param request - The declaration.
 * @returns The metric.
 * @throws Rejection when it is not the dialect's.
 */
export function metric(request: Request): Reading {
  const { context, path, program, site } = request;
  modelCall(context, site, "a metric");
  unbound(context, site);
  const [idNode, ...rest] = site.args.map((argument) => argument.value);
  const { callback } = site;
  if (
    idNode === undefined ||
    rest.length > 0 ||
    (callback?.result === undefined && callback?.block === undefined) ||
    callback.params.length > 0
  ) {
    return context.reject(
      site,
      "a metric of this form",
      `a metric takes its name and ${context.language === "python" ? "a lambda of one expression, or a decorated def that ends with return" : "an arrow function of one expression, or with a block that ends with return"}, with no parameters`,
    );
  }
  const id = stringOf(context, idNode, "a metric's name");
  let node: Metric = { body: [], e: 0, id };
  let head = site.to;
  if (callback.result !== undefined) {
    node = { body: [], e: expression(context, callback.result, [...path, "e"]), id };
  } else if (callback.block !== undefined) {
    const { block } = callback;
    context.kinds.scoped(() => {
      const read = readReturning(context, block, path, "a metric with a body");
      node = { body: read.body, e: read.e, id };
    });
    head = site.decorator === undefined ? block.open : site.call.to;
  }
  const read = node;

  return {
    commit: (trivia) => {
      program.metrics.push(withTrivia(read, trivia));
    },
    end: site.to,
    head,
  };
}
