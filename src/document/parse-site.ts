import { renameIdentifier } from "./print-api.ts";
import { describe } from "./parse-literals.ts";
import { asConstant } from "./parse-offers.ts";
import type { DocumentPath } from "./diagnostics.ts";
import type { ParseContext } from "./parse-context.ts";
import type { Argument, Block, Expr, Range, Stmt } from "./parse-syntax.ts";
import type {
  AgentLayer,
  Constant,
  Coupling,
  Kind,
  Layer,
  Metric,
  Parameter,
  Projection,
  Routine,
  Rule,
  Setup,
  Space,
} from "./schema.ts";
import type { Trivia } from "./schema-primitives.ts";

/** The function a model's setup or a rule is written as: an arrow function in TypeScript, a decorated function in Python. */
export interface Callback {
  /** The body of a block, when it has one. */
  readonly block: Block | undefined;
  /** The names of the parameters. */
  readonly params: readonly string[];
  /** The value of a function that is one expression. */
  readonly result: Expr | undefined;
}

/** A top-level statement of the program read as a call of the model API. */
export interface Site extends Range {
  /** The arguments, without the callback. */
  readonly args: readonly Argument[];
  /** The variable the call's result is bound to. */
  readonly binds: { readonly name: string; readonly range: Range } | undefined;
  /** The call. */
  readonly call: Expr & { readonly t: "call" };
  /** The callback. */
  readonly callback: Callback | undefined;
  /** The method called and the name it is called on: the model's variable, or none for the function `model`. */
  readonly callee: { readonly method: string; readonly object: string | undefined };
  /** The offset after the first line of the declaration the comment at its end follows, for a declaration that is written over several lines. */
  readonly headLine: number;
  /** Python: the offset of the decorator's `@`. */
  readonly decorator: number | undefined;
  /** The function definition, for a declaration that is a routine and has no call of the model API. */
  readonly definition: (Stmt & { readonly t: "definition" }) | undefined;
}

/** What the declarations of a program read so far make of the document. */
/** What a program declares of one tier: its space, kinds, setup and rules. A program of one world has one tier, the model itself. */
export class TierProgram {
  /** The kinds, in order. */
  public readonly kinds: Kind[] = [];

  /** The rules, in order. */
  public readonly rules: Rule[] = [];

  /** The setup, once read. */
  public setup: Setup | undefined;

  /** The space, once read. */
  public space: Space | undefined;
}

export class Program {
  /** The agent layers, in order. */
  public readonly agentLayers: AgentLayer[] = [];

  /** The tiers, in order: the first is the model's own, and a program of tiers names each. */
  public readonly tiers: TierProgram[] = [new TierProgram()];

  /** The name of each tier a program of tiers declares, in order, with the trivia beside each after the first. */
  public readonly tierNames: { readonly id: string; readonly trivia: Trivia | undefined }[] = [];

  /** The couplings, in order. */
  public readonly couplings: Coupling[] = [];

  /** The layers, in order. */
  public readonly layers: Layer[] = [];

  /** The metrics, in order. */
  public readonly metrics: Metric[] = [];

  /** The model's id. */
  public name: string | undefined;

  /** The parameters, in order. */
  public readonly params: Parameter[] = [];

  /** The constants, in order. */
  public readonly constants: Constant[] = [];

  /** How the ring is drawn, once read. */
  public projection: Projection | undefined;

  /** The reporters and procedures, in order. */
  public readonly routines: Routine[] = [];

  /** The comment above the model. */
  public title: string | undefined;
}

/**
 * A node with the trivia a program keeps beside it.
 * @param node - The node.
 * @param trivia - The trivia, or `undefined` for none.
 * @returns The node, with its trivia when there is any.
 */
export function withTrivia<T extends object>(node: T, trivia: Trivia | undefined): T {
  return trivia === undefined ? node : { ...node, trivia };
}

/** What a reader of a declaration is given. */
export interface Request {
  /** The parse. */
  readonly context: ParseContext;
  /** The tier a space, a kind, a setup or a rule is declared on: the model's own unless the call is on a tier's variable. */
  readonly tier: TierProgram;
  /** Where the next top-level statement starts, or the end of the text. */
  readonly next: number;
  /** The path of the declaration in the document, without its index when it is a member of a list. */
  readonly path: DocumentPath;
  /** What has been read so far. */
  readonly program: Program;
  /** The declaration, read as a call of the model API. */
  readonly site: Site;
}

/** What reading a declaration gives: where its first line's own text ends, for the comment after it, where it ends, and how to put it in the program once its trivia is known. */
export interface Reading {
  /** Puts the declaration in the program, with the trivia the program keeps beside it. */
  readonly commit: (trivia: Trivia | undefined) => void;
  /** Where the declaration ends in the text. */
  readonly end: number;
  /** Where its first line's own text ends. */
  readonly head: number;
}

/**
 * The value of a string literal an option or an argument is written as.
 * @param context - The parse.
 * @param argument - The expression.
 * @param what - What it is, for the message.
 * @returns The value.
 * @throws Rejection when it is not a string.
 */
export function stringOf(context: ParseContext, argument: Expr, what: string): string {
  if (argument.t !== "string") {
    return context.reject(
      argument,
      `${describe(context, argument)} where ${what} is expected`,
      `${what} is a string in quotes here`,
    );
  }

  return argument.value;
}

/**
 * Checks that a declaration is a call on the model.
 * @param context - The parse.
 * @param site - The declaration.
 * @param name - What it declares, for the message.
 * @throws Rejection when it is called on anything else.
 */
export function modelCall(context: ParseContext, site: Site, name: string): void {
  if (site.callee.object !== context.modelVariable) {
    context.reject(
      site,
      `a call of ${name} on something other than the model`,
      `${name} is called on the model, ${context.modelVariable ?? "the variable the model is declared into"}`,
    );
  }
}

/**
 * Checks that a declaration of a tier's member is a call on the model in a program of one world, or on a tier's variable in a program of tiers.
 * @param context - The parse.
 * @param site - The declaration.
 * @param name - What it declares, for the message.
 * @throws Rejection when it is called on anything else.
 */
export function tierCall(context: ParseContext, site: Site, name: string): void {
  const { object } = site.callee;
  const onTier = object !== undefined && context.tierVariables.has(object);
  if (context.tierVariables.size === 0 ? object !== context.modelVariable : !onTier) {
    context.reject(
      site,
      `a call of ${name} on something other than ${context.tierVariables.size === 0 ? "the model" : "a tier"}`,
      context.tierVariables.size === 0
        ? `${name} is called on the model, ${context.modelVariable ?? "the variable the model is declared into"}`
        : `${name} is called on the tier it belongs to, one of ${[...context.tierVariables.keys()].join(", ")}`,
    );
  }
}

/**
 * Checks that a declaration is bound to the variable the program refers to it by.
 * @param context - The parse.
 * @param site - The declaration.
 * @param id - The identifier it declares.
 * @returns The variable.
 * @throws Rejection when it is not bound, or bound to another name.
 */
export function bound(context: ParseContext, site: Site, id: string): string {
  const name = site.binds?.name;
  if (name === undefined || site.binds === undefined) {
    return context.reject(
      site,
      "a declaration that is not bound to a name",
      `bind the declaration to a variable named ${renameIdentifier(id)}, since the program reads it by that name`,
    );
  }
  if (name !== renameIdentifier(id)) {
    return context.reject(
      site.binds.range,
      `the variable ${name} for ${id}`,
      `the variable that holds ${id} is named ${renameIdentifier(id)}, which is how the program refers to it`,
    );
  }

  return name;
}

/**
 * Checks that a declaration is not bound to a variable.
 * @param context - The parse.
 * @param site - The declaration.
 * @throws Rejection when it is bound.
 */
export function unbound(context: ParseContext, site: Site): void {
  if (site.binds !== undefined) {
    context.reject(
      site.binds.range,
      "a declaration bound to a name",
      "only the model, a parameter, a constant and a kind are bound to a variable; this call stands on its own",
    );
  }
}

/**
 * The declaration of a routine, which is a function definition and not a call of the model API.
 * @param item - The definition.
 * @returns A site with no arguments, whose call stands for the head of the definition.
 */
function definitionSite(item: Stmt & { readonly t: "definition" }): Site {
  const head = { from: item.from, parenthesised: false, to: item.head };
  const call: Site["call"] = {
    ...head,
    args: [],
    callee: { ...head, name: item.name, t: "name" },
    t: "call",
  };

  return {
    args: [],
    binds: undefined,
    call,
    callback: undefined,
    callee: { method: "function", object: undefined },
    decorator: undefined,
    definition: item,
    from: item.from,
    headLine: item.head,
    to: item.to,
  };
}

/** What a program declares after its model, in the order it declares them, for a refusal. */
export const DECLARED =
  "its parameters, constants, tiers, space, kinds, routines, setup, rules, couplings, metrics, layers, agent layers and projection";

/** What a statement binds at the top of a program, when it binds a value to a name. */
function boundValue(item: Stmt): { readonly name: string; readonly value: Expr } | undefined {
  if (item.t === "declaration" && item.value !== undefined) {
    return { name: item.name, value: item.value };
  }

  return item.t === "assignment" && item.operator === "=" && item.target.t === "name"
    ? { name: item.target.name, value: item.value }
    : undefined;
}

/**
 * Refuses a value bound to a name at the top of a program when the model could hold it as a constant, naming the declaration to write.
 * @param context - The parse.
 * @param item - The statement.
 * @throws Rejection when it is such a value.
 */
function offerConstant(context: ParseContext, item: Stmt): void {
  const found = boundValue(item);
  const constant = found === undefined ? undefined : asConstant(context, found.name, found.value);
  if (found !== undefined && constant !== undefined) {
    context.reject(
      item,
      `a number named ${found.name} that the model does not declare`,
      `a number a model uses under a name is a constant, declared on the model: ${constant}`,
    );
  }
}

/**
 * Reads a top-level statement as a call of the model API.
 * @param context - The parse.
 * @param item - The statement.
 * @returns The call, what it binds and its callback.
 * @throws Rejection when the statement is not a call of the model API.
 */
export function siteOf(context: ParseContext, item: Stmt): Site {
  const reject = (what: string): never =>
    context.reject(
      item,
      what,
      `${what} is not part of the motes dialect at the top of a program; the top level declares the model, then ${DECLARED}, with calls of the model API`,
    );
  offerConstant(context, item);
  let call: Expr | undefined;
  let binds: Site["binds"];
  let decorator: number | undefined;
  let callback: Callback | undefined;
  let headLine = item.to;
  switch (item.t) {
    case "declaration":
      if (item.keyword !== "const" || item.value === undefined) {
        return reject(`a declaration with ${item.keyword}`);
      }
      call = item.value;
      binds = { name: item.name, range: item.nameRange };
      break;
    case "assignment":
      if (item.operator !== "=" || item.target.t !== "name") {
        return reject("an assignment of this form");
      }
      call = item.value;
      binds = { name: item.target.name, range: item.target };
      break;
    case "expression":
      call = item.expr;
      break;
    case "definition": {
      const [only, ...more] = item.decorators;
      if (only === undefined && more.length === 0) {
        return definitionSite(item);
      }
      if (only === undefined || more.length > 0) {
        return reject("a function with other than one decorator");
      }
      call = only.call;
      decorator = only.at;
      callback = { block: item.body, params: item.params, result: undefined };
      headLine = only.call.to;
      break;
    }
    case "unsupported":
      return reject(item.construct);
    case "return":
      return reject("a return at the top level");
    case "break":
    case "continue":
      return reject(`${item.t} at the top level`);
    case "import":
      return reject("a second import");
    case "export":
      return reject("an export before the last line");
    case "for":
      return reject("a loop at the top level");
    case "if":
      return reject("an if at the top level");
    case "pass":
      return reject("pass at the top level");
  }
  if (call.t !== "call") {
    return reject("something that is not a call");
  }
  const { callee } = call;
  const method =
    callee.t === "name"
      ? { method: callee.name, object: undefined }
      : callee.t === "member" && callee.object.t === "name"
        ? { method: callee.property, object: callee.object.name }
        : undefined;
  if (method === undefined) {
    return reject("a call of this form");
  }
  const last = call.args.at(-1);
  let args = call.args;
  if (callback === undefined && last?.value.t === "function") {
    callback = { block: last.value.block, params: last.value.params, result: last.value.result };
    args = call.args.slice(0, -1);
  }

  return {
    args,
    binds,
    call,
    callback,
    callee: method,
    decorator,
    definition: undefined,
    from: item.from,
    headLine,
    to: item.to,
  };
}
