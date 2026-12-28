import { memberRead } from "./parse-members.ts";
import { BINARY_MATH, MATH_FUNCTIONS } from "./schema-types.ts";
import { undeclared } from "./parse-offers.ts";
import { describe, numberValue } from "./parse-literals.ts";
import { nearest } from "./parse-suggestions.ts";
import { spell, unspell } from "./print-api.ts";
import type { DocumentPath } from "./diagnostics.ts";
import type { ParseContext } from "./parse-context.ts";
import type { Expr } from "./parse-syntax.ts";
import type { Expression, ExpressionKind, ExpressionNode } from "./schema-nodes.ts";

/** The operands of `fractalNoise`: the seed, the point and the number of octaves. */
const FRACTAL_NOISE_ARITY = 3;
/** The operands of the engine's group sizes: the motes, the side of the torus and the link distance. */
const GROUP_SIZES_ARITY = 3;

type RecognisedKind = Exclude<ExpressionKind, "number">;
type ArithmeticOperator = "*" | "+" | "-" | "/";
type ComparisonOperator = "!=" | "<" | "<=" | "==" | ">" | ">=";

/** A reference to a field of a kind, as written `kind.field`. */
export interface FieldReference {
  /** The field's name. */
  readonly field: string;
  /** The kind's id. */
  readonly kind: string;
}

/** The expression an `Args` is read from: the parse, the node and its path in the document. */
export interface Call {
  /** The parse. */
  readonly context: ParseContext;
  /** The expression. */
  readonly node: Expr;
  /** Its path in the document. */
  readonly path: DocumentPath;
}

/**
 * The arguments of one use of a call or a method as the table that recognises it reads them: each is checked and given the path of the member of the document it fills.
 */
export class Args {
  readonly #context: ParseContext;

  readonly #operands: readonly Expr[];

  readonly #path: DocumentPath;

  readonly #receiver: Expr | undefined;

  readonly #whole: Expr;

  /**
   * Reads the operands of an expression.
   * @param call - The expression the operands are of.
   * @param operands - The operands in the order the expression's form takes them.
   * @param receiver - The expression a method is called on.
   */
  public constructor(call: Call, operands: readonly Expr[], receiver?: Expr) {
    this.#context = call.context;
    this.#whole = call.node;
    this.#path = call.path;
    this.#operands = operands;
    this.#receiver = receiver;
  }

  /** The parse. */
  public get context(): ParseContext {
    return this.#context;
  }

  /** How many operands there are. */
  public get count(): number {
    return this.#operands.length;
  }

  /**
   * The expression an operand is.
   * @param index - Which operand.
   * @param member - The member of the node it fills.
   * @returns The expression.
   */
  public expression(index: number, member: string): Expression {
    return expression(this.#context, this.#operand(index), [...this.#path, member]);
  }

  /**
   * Every operand as an expression, for a node that holds a list of them.
   * @param member - The member of the node that holds the list.
   * @returns The expressions.
   */
  public expressions(member: string): Expression[] {
    return this.#operands.map((operand, index) =>
      expression(this.#context, operand, [...this.#path, member, index]),
    );
  }

  /**
   * The expression a method is called on.
   * @param member - The member of the node it fills.
   * @returns The expression.
   */
  public receiver(member: string): Expression {
    if (this.#receiver === undefined) {
      throw new Error("a call has no receiver");
    }

    return expression(this.#context, this.#receiver, [...this.#path, member]);
  }

  /**
   * The fields of a spawned mote, written as an object in TypeScript and a dictionary in Python.
   * @param index - Which operand.
   * @param member - The member of the node that holds the fields.
   * @returns Each field's name and its value.
   */
  public fieldValues(index: number, member: string): { field: string; value: Expression }[] {
    const operand = this.#operand(index);
    if (operand.t !== "object") {
      return this.#context.reject(
        operand,
        "something that is not a set of field values",
        `${describe(this.#context, operand)} is not a set of field values; write them as ${this.#context.language === "python" ? '{"field": value}' : "{ field: value }"}`,
      );
    }

    return operand.entries.map((entry, position) => {
      if (entry.key === undefined) {
        return this.#context.reject(
          entry,
          "a field value of this form",
          "a field value is written as a name or a string, a colon and a value",
        );
      }

      return {
        field: entry.key,
        value: expression(this.#context, entry.value, [...this.#path, member, position, "value"]),
      };
    });
  }

  /**
   * The kind an operand names.
   * @param index - Which operand.
   * @returns The kind's id.
   */
  public kind(index: number): string {
    return kindNamed(this.#context, this.#operand(index));
  }

  /**
   * The field an operand names as `kind.field`.
   * @param index - Which operand.
   * @returns The reference.
   */
  public reference(index: number): FieldReference {
    return fieldReference(this.#context, this.#operand(index));
  }

  #operand(index: number): Expr {
    const found = this.#operands[index];
    if (found === undefined) {
      return this.#context.reject(this.#whole, "a missing argument", "an argument is missing here");
    }

    return found;
  }
}

/**
 * The kind a name in an expression stands for.
 * @param context - The parse.
 * @param node - The expression, which must be the name of a declared kind.
 * @returns The kind's id.
 * @throws Rejection when it is anything else.
 */
export function kindNamed(context: ParseContext, node: Expr): string {
  const found = node.t === "name" ? context.kindVariables.get(node.name) : undefined;
  if (found === undefined) {
    return context.reject(
      node,
      "a name that is not a kind",
      `${describe(context, node)} is not a declared kind; name the variable a kind was declared into`,
    );
  }

  return found;
}

/**
 * A field of a kind as written `kind.field`.
 * @param context - The parse.
 * @param node - The expression.
 * @returns The reference.
 * @throws Rejection when it is not of that form.
 */
export function fieldReference(context: ParseContext, node: Expr): FieldReference {
  if (node.t !== "member") {
    return context.reject(
      node,
      "something that is not a field reference",
      `${describe(context, node)} is not a field reference; write the kind, a dot and the field, as in cell.alive`,
    );
  }

  return { field: node.property, kind: kindNamed(context, node.object) };
}

const MEMBERS_OF_A_LIST = [
  "all",
  "best",
  "byCell",
  "count",
  "countWhere",
  "first",
  "near",
  "neighbours",
  "occupants",
  "occupantsAt",
  "sum",
  "within",
];

/** The functions of the model API that make a statement rather than a value, or declare something, with what to say of each. */
const NOT_A_VALUE: Readonly<Record<string, string>> = {
  conserved: "conserved(...) declares a field, inside a kind",
  f64: "f64(...) declares a field, inside a kind",
  generated: "generated(...) declares a field, inside a patch kind",
  i32: "i32(...) declares a field, inside a kind",
  model: "model(...) declares the model, once, at the top",
  range: "range(n) is the count of a repeat, in for (const i of range(n))",
  withAppended:
    "withAppended(list, value) is a statement, written list = withAppended(list, value)",
  withItemAt:
    "withItemAt(list, index, value) is a statement, written list = withItemAt(list, index, value)",
  spawn: "spawn(...) is a statement",
  transfer: "transfer(...) is a statement",
  u8: "u8(...) declares a field, inside a kind",
};

/** One kind of expression and how a program writes it. */
interface Recogniser<K extends RecognisedKind> {
  /** The form, with the names of the model API it is written with, in TypeScript. */
  readonly form:
    | { readonly arity: number; readonly method: string; readonly t: "method" }
    | { readonly arity: number | undefined; readonly names: readonly string[]; readonly t: "call" }
    | { readonly t: "atom" | "list" | "member" | "operator" | "routine" };
  /** Makes the node from the call's operands, where the form is a call or a method. */
  readonly build?: (args: Args, name: string) => ExpressionNode<K>;
}

const apiCall = <K extends RecognisedKind>(
  names: readonly string[],
  arity: number | undefined,
  build: (args: Args, name: string) => ExpressionNode<K>,
): Recogniser<K> => ({ build, form: { arity, names, t: "call" } });

const apiMethod = <K extends RecognisedKind>(
  name: string,
  arity: number,
  build: (args: Args) => ExpressionNode<K>,
): Recogniser<K> => ({ build, form: { arity, method: name, t: "method" } });

const isMath = (name: string): name is (typeof MATH_FUNCTIONS)[number] =>
  MATH_FUNCTIONS.some((candidate) => candidate === name);

/**
 * How a program writes each kind of expression, one entry per kind the schema defines. A call or a method names the API member it is written with and builds its node from its operands; the other forms are written with the language's own syntax (a name, a member read, an operator), which `expression` reads.
 */
export const EXPRESSION_RECOGNISERS: { readonly [K in RecognisedKind]: Recogniser<K> } = {
  all: { form: { t: "member" } },
  and: { form: { t: "operator" } },
  arith: { form: { t: "operator" } },
  ascending: apiCall(["ascending"], 1, (a) => ({ k: "ascending", list: a.expression(0, "list") })),
  at: { form: { t: "member" } },
  below: apiCall(["below"], 1, (a) => ({ k: "below", n: a.expression(0, "n") })),
  best: apiMethod("best", 1, (a) => {
    const { field, kind } = a.reference(0);

    return { field, k: "best", kind, list: a.receiver("list") };
  }),
  byCell: { form: { t: "member" } },
  call: { form: { t: "routine" } },
  cell: { form: { t: "member" } },
  cellIndex: apiCall(["cellIndex"], 1, (a) => ({ k: "cellIndex", mote: a.expression(0, "mote") })),
  lightDelay: apiCall(["lightDelay"], 2, (a) => ({
    from: a.expression(0, "from"),
    k: "lightDelay",
    to: a.expression(1, "to"),
  })),
  linkDelays: apiCall(["linkDelays"], 1, (a) => ({
    channel: a.expression(0, "channel"),
    k: "linkDelays",
  })),
  linkTargets: apiCall(["linkTargets"], 1, (a) => ({
    channel: a.expression(0, "channel"),
    k: "linkTargets",
  })),
  moteAt: { form: { t: "member" } },
  orbitPosition: apiCall(["orbitPosition"], 1, (a) => ({
    cell: a.expression(0, "cell"),
    k: "orbitPosition",
  })),
  received: apiCall(["received"], 1, (a) => ({
    channel: a.expression(0, "channel"),
    k: "received",
  })),
  slot: { form: { t: "member" } },
  woken: apiCall(["woken"], 1, (a) => ({ k: "woken", kind: a.kind(0) })),
  cellOf: apiCall(["cellOf"], 1, (a) => ({ k: "cellOf", point: a.expression(0, "point") })),
  cellsWithin: apiCall(["cellsWithin"], 2, (a) => ({
    cell: a.expression(0, "cell"),
    k: "cellsWithin",
    radius: a.expression(1, "radius"),
  })),
  centreOf: apiCall(["centreOf"], 1, (a) => ({ cell: a.expression(0, "cell"), k: "centreOf" })),
  chance: apiCall(["chance"], 1, (a) => ({ k: "chance", p: a.expression(0, "p") })),
  choice: { form: { t: "operator" } },
  cmp: { form: { t: "operator" } },
  cond: { form: { t: "operator" } },
  const: { form: { t: "member" } },
  contains: apiCall(["includesValue"], 2, (a) => ({
    k: "contains",
    list: a.expression(0, "list"),
    value: a.expression(1, "value"),
  })),
  coordinate: apiCall(["coordinate"], 2, (a) => ({
    at: a.expression(0, "at"),
    axis: a.expression(1, "axis"),
    k: "coordinate",
  })),
  count: apiCall(["count"], 1, (a) => ({ k: "count", kind: a.kind(0) })),
  countWhere: apiMethod("countWhere", 2, (a) => {
    const { field, kind } = a.reference(0);

    return {
      field,
      k: "countWhere",
      kind,
      list: a.receiver("list"),
      value: a.expression(1, "value"),
    };
  }),
  false: { form: { t: "atom" } },
  firstOccupant: apiMethod("firstOccupant", 1, (a) => ({
    at: a.receiver("at"),
    k: "firstOccupant",
    kind: a.kind(0),
  })),
  fractalNoise: apiCall(["fractalNoise"], FRACTAL_NOISE_ARITY, (a) => ({
    k: "fractalNoise",
    octaves: a.expression(2, "octaves"),
    point: a.expression(1, "point"),
    seed: a.expression(0, "seed"),
  })),
  groupSizes: apiCall(["groupSizes"], GROUP_SIZES_ARITY, (a) => ({
    k: "groupSizes",
    link: a.expression(2, "link"),
    list: a.expression(0, "list"),
    size: a.expression(1, "size"),
  })),
  infinity: { form: { t: "atom" } },
  item: apiCall(["itemAt"], 2, (a) => ({
    index: a.expression(1, "index"),
    k: "item",
    list: a.expression(0, "list"),
  })),
  length: apiCall(["lengthOf"], 1, (a) => ({ k: "length", list: a.expression(0, "list") })),
  local: { form: { t: "atom" } },
  math: apiCall(MATH_FUNCTIONS, undefined, (a, name) => {
    if (!isMath(name)) {
      throw new Error(`${name} is not a maths function`);
    }

    return a.count > 1
      ? { fn: name, k: "math", x: a.expression(0, "x"), y: a.expression(1, "y") }
      : { fn: name, k: "math", x: a.expression(0, "x") };
  }),
  me: { form: { t: "atom" } },
  meanNearestNeighbour: apiCall(["meanNearestNeighbour"], 2, (a) => ({
    k: "meanNearestNeighbour",
    list: a.expression(0, "list"),
    size: a.expression(1, "size"),
  })),
  minus: apiCall(["without"], 2, (a) => ({
    k: "minus",
    list: a.expression(0, "list"),
    removed: a.expression(1, "removed"),
  })),
  motes: apiCall(["emptyMotes"], 1, (a) => ({ k: "motes", kind: a.kind(0) })),
  near: apiMethod("near", 2, (a) => ({
    k: "near",
    kind: a.kind(0),
    of: a.receiver("of"),
    radius: a.expression(1, "radius"),
  })),
  neighbours: apiMethod("neighbours", 0, (a) => ({ k: "neighbours", of: a.receiver("of") })),
  neighboursOf: apiCall(["neighboursOf"], 1, (a) => ({
    cell: a.expression(0, "cell"),
    k: "neighboursOf",
  })),
  not: { form: { t: "operator" } },
  numbers: { form: { t: "list" } },
  occupantCount: apiMethod("count", 1, (a) => ({
    at: a.receiver("at"),
    k: "occupantCount",
    kind: a.kind(0),
  })),
  occupantsAt: { form: { t: "member" } },
  occupants: apiMethod("occupants", 1, (a) => ({
    at: a.receiver("at"),
    k: "occupants",
    kind: a.kind(0),
  })),
  of: { form: { t: "member" } },
  or: { form: { t: "operator" } },
  param: { form: { t: "member" } },
  pick: apiCall(["pick"], 1, (a) => ({ k: "pick", list: a.expression(0, "list") })),
  pos: apiCall(["position"], undefined, (a) => {
    const [first, ...rest] = a.expressions("coords");
    if (first === undefined) {
      throw new Error("a position has a coordinate");
    }

    return { coords: [first, ...rest], k: "pos" };
  }),
  random: apiCall(["random"], 0, () => ({ k: "random" })),
  rem: { form: { t: "operator" } },
  seed: apiCall(["seed"], 0, () => ({ k: "seed" })),
  sum: apiMethod("sum", 1, (a) => {
    const { field, kind } = a.reference(0);

    return { field, k: "sum", kind, list: a.receiver("list") };
  }),
  take: apiCall(["takeFirst"], 2, (a) => ({
    count: a.expression(1, "count"),
    k: "take",
    list: a.expression(0, "list"),
  })),
  tick: apiCall(["tick"], 0, () => ({ k: "tick" })),
  total: apiCall(["total"], 1, (a) => {
    const { field, kind } = a.reference(0);

    return { field, k: "total", kind };
  }),
  true: { form: { t: "atom" } },
  valueNoise: apiCall(["valueNoise"], 2, (a) => ({
    k: "valueNoise",
    point: a.expression(1, "point"),
    seed: a.expression(0, "seed"),
  })),
  within: apiMethod("within", 1, (a) => ({
    k: "within",
    of: a.receiver("of"),
    radius: a.expression(0, "radius"),
  })),
};

const RECOGNISERS = Object.values(EXPRESSION_RECOGNISERS);

function recogniserFor(
  form: "call" | "method",
  name: string,
): { build: (args: Args, name: string) => Expression; arity: number | undefined } | undefined {
  for (const recogniser of RECOGNISERS) {
    const { build } = recogniser;
    const shape = recogniser.form;
    if (build === undefined) {
      continue;
    }
    if (form === "call" && shape.t === "call" && shape.names.includes(name)) {
      return { arity: shape.arity, build };
    }
    if (form === "method" && shape.t === "method" && shape.method === name) {
      return { arity: shape.arity, build };
    }
  }

  return undefined;
}

type Operator =
  | { readonly kind: "and" }
  | { readonly kind: "not" }
  | { readonly kind: "or" }
  | { readonly kind: "rem" }
  | { readonly kind: "arith"; readonly op: ArithmeticOperator }
  | { readonly kind: "cmp"; readonly op: ComparisonOperator }
  | { readonly reason: string };

const ARITHMETIC: Readonly<Record<string, Operator>> = {
  "*": { kind: "arith", op: "*" },
  "+": { kind: "arith", op: "+" },
  "-": { kind: "arith", op: "-" },
};
const COMPARISONS: Readonly<Record<string, Operator>> = {
  "<": { kind: "cmp", op: "<" },
  "<=": { kind: "cmp", op: "<=" },
  ">": { kind: "cmp", op: ">" },
  ">=": { kind: "cmp", op: ">=" },
};

/** The operators of each language and what each is in the document, or why it is refused. */
const OPERATORS: Readonly<Record<"python" | "typescript", Readonly<Record<string, Operator>>>> = {
  python: {
    ...ARITHMETIC,
    ...COMPARISONS,
    "!=": { kind: "cmp", op: "!=" },
    "%": { reason: "write the remainder as fmod(a, b), which keeps the sign the engine keeps" },
    "/": {
      reason: "write a division as divide(a, b), which gives an infinity or NaN for a zero divisor",
    },
    "==": { kind: "cmp", op: "==" },
    and: { kind: "and" },
    not: { kind: "not" },
    or: { kind: "or" },
  },
  typescript: {
    ...ARITHMETIC,
    ...COMPARISONS,
    "!": { kind: "not" },
    "!=": { kind: "cmp", op: "!=" },
    "!==": { kind: "cmp", op: "!=" },
    "%": { kind: "rem" },
    "&&": { kind: "and" },
    "/": { kind: "arith", op: "/" },
    "==": { kind: "cmp", op: "==" },
    "===": { kind: "cmp", op: "==" },
    "||": { kind: "or" },
  },
};

function isComparison(context: ParseContext, operator: string): boolean {
  const form = OPERATORS[context.language][operator];

  return form !== undefined && "kind" in form && form.kind === "cmp";
}

/** The functions the dialect calls in an expression, as the language spells them. */
function functionNames(context: ParseContext): string[] {
  return RECOGNISERS.flatMap((recogniser) =>
    recogniser.form.t === "call" ? recogniser.form.names : [],
  ).map((name) => spell(name, context.language));
}

/**
 * The reason a construct of the grammar that the dialect has no form for is refused.
 * @param construct - What it is called.
 * @returns The reason, with what the dialect has instead.
 */
export function unsupportedReason(construct: string): string {
  return `${construct} is not part of the motes dialect; an expression is a number, a name, an operator, a comparison, a condition or a call of the model API, and a statement is an assignment, a call that writes, an if or a loop`;
}

/**
 * Refuses a call that has an argument of a form the grammar reads but the dialect does not have (a spread, a starred argument), so the message names it rather than the call's argument count.
 * @param context - The parse.
 * @param node - The call.
 * @throws Rejection at the first such argument.
 */
export function refuseUnsupportedArguments(
  context: ParseContext,
  node: Expr & { readonly t: "call" },
): void {
  for (const argument of node.args) {
    if (argument.value.t === "unsupported") {
      context.reject(
        argument,
        argument.value.construct,
        unsupportedReason(argument.value.construct),
      );
    }
  }
}

function callExpression(
  context: ParseContext,
  node: Expr & { readonly t: "call" },
  path: DocumentPath,
): Expression {
  const target = node.callee;
  refuseUnsupportedArguments(context, node);
  const named = node.args.find((argument) => argument.name !== undefined);
  if (named !== undefined) {
    return context.reject(
      named,
      "a keyword argument",
      "a keyword argument is not part of the motes dialect in an expression; pass the value by position",
    );
  }
  const operands = node.args.map((argument) => argument.value);
  if (target.t === "name") {
    return freeCall({ context, node, path }, target, operands);
  }
  if (target.t === "member") {
    return methodCall(
      { context, node, path },
      { name: target.property, receiver: target.object },
      operands,
    );
  }

  return context.reject(
    node,
    "a call of this form",
    "a call of this form is not part of the motes dialect; call a function of the model API by name",
  );
}

function checkArity(call: Call, name: string, arity: number | undefined, count: number): void {
  const { context, node } = call;
  const wrong = arity === undefined ? count === 0 : arity !== count;
  if (wrong) {
    context.reject(
      node,
      `a call of ${name} with ${String(count)} arguments`,
      arity === undefined
        ? `${name} needs at least one argument`
        : `${name} takes ${String(arity)} argument${arity === 1 ? "" : "s"}, not ${String(count)}`,
    );
  }
}

function freeCall(
  call: Call,
  target: Expr & { readonly t: "name" },
  operands: readonly Expr[],
): Expression {
  const { context, node } = call;
  const routine = context.routineNamed(target.name);
  if (routine !== undefined) {
    return {
      args: operands.map((operand, index) =>
        expression(context, operand, [...call.path, "args", index]),
      ),
      k: "call",
      name: routine,
    };
  }
  const typescript = context.member(target.name);
  if (typescript !== undefined && !context.imported.has(typescript)) {
    return context.reject(
      target,
      `a call of ${target.name} that is not imported`,
      `${target.name} is a function of the model API; import it from the model API before using it`,
    );
  }
  if (context.language === "python" && (target.name === "divide" || target.name === "fmod")) {
    const [a, b, ...more] = operands;
    checkArity(call, target.name, 2, operands.length);
    if (a === undefined || b === undefined || more.length > 0) {
      throw new Error("a call of two arguments has two");
    }
    const args = new Args(call, [a, b]);

    return target.name === "divide"
      ? { a: args.expression(0, "a"), b: args.expression(1, "b"), k: "arith", op: "/" }
      : { a: args.expression(0, "a"), b: args.expression(1, "b"), k: "rem" };
  }
  const found = typescript === undefined ? undefined : recogniserFor("call", typescript);
  if (typescript !== undefined && found !== undefined) {
    const arity = isMath(typescript) ? (BINARY_MATH.includes(typescript) ? 2 : 1) : found.arity;
    checkArity(call, target.name, arity, operands.length);

    return found.build(new Args(call, operands), typescript);
  }
  const hint = typescript === undefined ? undefined : NOT_A_VALUE[typescript];
  if (hint !== undefined) {
    return context.reject(
      node,
      `a call of ${target.name} where a value is expected`,
      `${hint}, and is not a value here`,
    );
  }
  const close = nearest(target.name, functionNames(context));

  return context.reject(
    target,
    `a call of ${target.name}`,
    `${target.name} is not a function of the motes dialect, which calls only the model API's functions${
      close === undefined ? ` (${functionNames(context).join(", ")})` : `; the nearest is ${close}`
    }`,
  );
}

/**
 * Reads the patch under a mote as TypeScript writes it, `cell.at(cellIndex(mote))`: the patches kind's own `at` of the cell the mote is in, which has the kind's fields in its type.
 * @param call - The call of `at`.
 * @param receiver - What `at` is called on.
 * @param operands - The call's arguments.
 * @returns The `cell` node.
 * @throws Rejection when it is not of that form.
 */
function moteOfKind(call: Call, receiver: Expr, operands: readonly Expr[]): Expression {
  const { context } = call;
  checkArity(call, "at", 1, operands.length);
  const [index] = operands;
  const kind = kindNamed(context, receiver);
  const [argument] = index?.t === "call" ? index.args : [];
  if (
    context.language === "typescript" &&
    context.kinds.patch?.id === kind &&
    index?.t === "call" &&
    context.member(index.callee.t === "name" ? index.callee.name : "") === "cellIndex" &&
    argument !== undefined
  ) {
    return { k: "cell", mote: expression(context, argument.value, [...call.path, "mote"]) };
  }
  if (index === undefined) {
    throw new Error("at has its argument once its arity is checked");
  }

  return { k: "moteAt", kind, slot: expression(context, index, [...call.path, "slot"]) };
}

function methodCall(
  call: Call,
  target: { readonly name: string; readonly receiver: Expr },
  operands: readonly Expr[],
): Expression {
  const { context, node } = call;
  const typescript = unspell(target.name, context.language);
  if (typescript === "occupantsAt" && target.receiver.t === "name") {
    checkArity(call, target.name, 1, operands.length);

    return {
      cell: new Args(call, operands, target.receiver).expression(0, "cell"),
      k: "occupantsAt",
      kind: kindNamed(context, target.receiver),
    };
  }
  if (typescript === "at" && target.receiver.t === "name") {
    return moteOfKind(call, target.receiver, operands);
  }
  if ((typescript === "all" || typescript === "byCell") && target.receiver.t === "name") {
    checkArity(call, target.name, 0, operands.length);

    return { k: typescript, kind: kindNamed(context, target.receiver) };
  }
  const found =
    spell(typescript, context.language) === target.name
      ? recogniserFor("method", typescript)
      : undefined;
  if (found === undefined) {
    const close = nearest(
      target.name,
      MEMBERS_OF_A_LIST.map((name) => spell(name, context.language)),
    );

    return context.reject(
      node,
      `the member ${target.name}`,
      `${target.name} is not a member of the model API that an expression may call${
        close === undefined ? "" : `; the nearest is ${close}`
      }`,
    );
  }
  checkArity(call, target.name, found.arity, operands.length);

  return found.build(new Args(call, operands, target.receiver), typescript);
}

/**
 * Whether a name is the model API's `INFINITY`, which must be imported to be used.
 * @param context - The parse.
 * @param node - The name.
 * @returns True for `INFINITY`.
 * @throws Rejection when it is not imported.
 */
function isInfinity(context: ParseContext, node: Expr & { readonly t: "name" }): boolean {
  if (context.member(node.name) !== "INFINITY") {
    return false;
  }
  if (!context.imported.has("INFINITY")) {
    return context.reject(
      node,
      "INFINITY that is not imported",
      "INFINITY is a constant of the model API; import it before using it",
    );
  }

  return true;
}

function bareName(context: ParseContext, node: Expr & { readonly t: "name" }): Expression {
  if (node.name === "me") {
    return { k: "me" };
  }
  if (isInfinity(context, node)) {
    return { k: "infinity" };
  }
  if (node.name === "Infinity") {
    return context.reject(
      node,
      "the name Infinity",
      "infinity is INFINITY, a constant of the model API; import it before using it",
    );
  }
  const restored = context.identifier(node, node.name);
  if (context.kinds.declared(restored)) {
    return { k: "local", name: restored };
  }
  if (context.parameterVariables.has(node.name)) {
    return context.reject(
      node,
      `the parameter ${node.name} read without .value`,
      `a parameter is read as ${node.name}.value`,
    );
  }
  if (context.constantVariables.has(node.name)) {
    return context.reject(
      node,
      `the constant ${node.name} read without .value`,
      `a constant is read as ${node.name}.value`,
    );
  }
  if (context.kindVariables.has(node.name)) {
    return context.reject(
      node,
      `the kind ${node.name} used as a value`,
      `a kind is not a value; it is named inside count(${node.name}), ${node.name}.all() and a field reference such as ${node.name}.field`,
    );
  }

  return context.reject(node, `the name ${node.name}`, undeclared(context, node));
}

/**
 * Reads a test that a choice parameter has a chosen text: `rule.value === "majority"` in TypeScript and `rule.value == "majority"` in Python.
 * @param context - The parse.
 * @param node - The comparison, whose right side is a string.
 * @param operator - The comparison operator.
 * @returns The test.
 * @throws Rejection when the left side is not the value of a declared parameter or the operator is not equality.
 */
function choiceTest(
  context: ParseContext,
  node: Expr & { readonly t: "binary" },
  operator: ComparisonOperator,
): Expression {
  const { left, right } = node;
  const parameter =
    left.t === "member" && left.property === "value" && left.object.t === "name"
      ? context.parameterVariables.get(left.object.name)
      : undefined;
  if (right.t !== "string" || parameter === undefined || operator !== "==") {
    return context.reject(
      node,
      "a comparison with a string",
      `a string is compared only with the value of a choice parameter for equality, as in ${context.language === "python" ? 'rule.value == "majority"' : 'rule.value === "majority"'}`,
    );
  }

  return { is: right.value, k: "choice", param: parameter };
}

function operation(
  context: ParseContext,
  node: Expr & { readonly t: "binary" },
  path: DocumentPath,
): Expression {
  const form = OPERATORS[context.language][node.operator];
  if (form === undefined || "reason" in form) {
    return context.reject(
      node,
      `the operator ${node.operator}`,
      `the operator ${node.operator} is not part of the motes dialect${
        form === undefined ? "" : `; ${form.reason}`
      }`,
    );
  }
  const chained = [node.left, node.right].find(
    (operand) =>
      operand.t === "binary" && !operand.parenthesised && isComparison(context, operand.operator),
  );
  if (form.kind === "cmp" && chained !== undefined && context.language === "python") {
    return context.reject(
      node,
      "a chained comparison",
      "a chained comparison is not part of the motes dialect, since it reads differently in the other language; compare two values at a time and join the comparisons with and",
    );
  }
  if (form.kind === "cmp" && node.right.t === "string") {
    return choiceTest(context, node, form.op);
  }
  const args = new Args({ context, node, path }, [node.left, node.right]);
  switch (form.kind) {
    case "arith":
      return { a: args.expression(0, "a"), b: args.expression(1, "b"), k: "arith", op: form.op };
    case "cmp":
      return { a: args.expression(0, "a"), b: args.expression(1, "b"), k: "cmp", op: form.op };
    case "and":
      return { a: args.expression(0, "a"), b: args.expression(1, "b"), k: "and" };
    case "or":
      return { a: args.expression(0, "a"), b: args.expression(1, "b"), k: "or" };
    case "rem":
      return { a: args.expression(0, "a"), b: args.expression(1, "b"), k: "rem" };
    case "not":
    default:
      return context.reject(node, "a binary use of not", "not takes one operand");
  }
}

function recognise(context: ParseContext, node: Expr, path: DocumentPath): Expression {
  switch (node.t) {
    case "number":
      return numberValue(context, node);
    case "boolean":
      return { k: node.value ? "true" : "false" };
    case "name":
      return bareName(context, node);
    case "member":
      return memberRead(context, node, path);
    case "call":
      return callExpression(context, node, path);
    case "unary": {
      const form = OPERATORS[context.language][node.operator];
      if (node.operator === "-" && node.operand.t === "number") {
        return -numberValue(context, node.operand);
      }
      if (node.operator === "-" && node.operand.t === "name" && isInfinity(context, node.operand)) {
        return { k: "infinity", negative: true };
      }
      if (form !== undefined && "kind" in form && form.kind === "not") {
        return { a: expression(context, node.operand, [...path, "a"]), k: "not" };
      }

      return context.reject(
        node,
        `the operator ${node.operator}`,
        `the operator ${node.operator} is not part of the motes dialect; a negative number is written out (-1), and a negation is not${context.language === "python" ? " (not x)" : " (!x)"}`,
      );
    }
    case "binary":
      return operation(context, node, path);
    case "conditional":
      return {
        k: "cond",
        otherwise: expression(context, node.otherwise, [...path, "otherwise"]),
        then: expression(context, node.then, [...path, "then"]),
        when: expression(context, node.when, [...path, "when"]),
      };
    case "string":
      return context.reject(
        node,
        "a string",
        "a string is not a value of the motes dialect; strings name things in declarations",
      );
    case "list":
      return {
        items: node.items.map((item, index) =>
          expression(context, item, [...path, "items", index]),
        ),
        k: "numbers",
      };
    case "tuple":
    case "object":
      return context.reject(
        node,
        node.t === "object" ? "an object or a dictionary" : "a tuple",
        `${node.t === "object" ? "an object or a dictionary" : "a tuple"} is not a value of the motes dialect; a list of motes comes from neighbours(), all(), occupants() and within()`,
      );
    case "function":
      return context.reject(
        node,
        context.language === "python" ? "a lambda" : "an arrow function",
        `${context.language === "python" ? "a lambda" : "an arrow function"} is not part of the motes dialect except as the body of a metric, a rule or the setup`,
      );
    case "unsupported":
    default:
      return context.reject(node, node.construct, unsupportedReason(node.construct));
  }
}

/**
 * Reads an expression of the program as the document's expression, recording its range in the source map.
 * @param context - The parse.
 * @param node - What the language's syntax tree says of the expression.
 * @param path - The expression's path in the document.
 * @returns The expression.
 * @throws Rejection when the expression is outside the dialect.
 */
export function expression(context: ParseContext, node: Expr, path: DocumentPath): Expression {
  const value = recognise(context, node, path);
  context.span(node, path);

  return value;
}
