import * as z from "zod/mini";
import { MAX_LOOP_COUNT } from "./loop-bounds.ts";
import { camelName, identifier, singleLine, trivia } from "./schema-primitives.ts";
import type { Trivia } from "./schema-primitives.ts";

// Expressions. A number is its own node; every other node is an object tagged by `k`. The nodes are objects rather than tagged tuples because `discriminatedUnion` takes objects only, and it is what lets a diagnostic name the one member of one node that is wrong. A node refers to `expression` or `statement` from a getter, the one form of self-reference zod keeps typed.

// The recursive types are written out because a schema that refers to itself cannot give its type through a declaration file (the compiler would have to print a type that grows with every level). The schema is still what validates, and the checks below fail the build when a node's schema and its entry here differ in either direction, so the two cannot drift apart.

type MathFunction = (typeof MATH_FUNCTIONS)[number];

/** The members of each kind of expression node besides its tag `k`; `unknown` is a node with no members, which intersects with the tag to the tag alone. */
interface ExpressionMembers {
  all: { kind: string };
  and: { a: Expression; b: Expression };
  arith: { a: Expression; b: Expression; op: "*" | "+" | "-" | "/" };
  ascending: { list: Expression };
  at: { mote: Expression };
  below: { n: Expression };
  best: { field: string; kind: string; list: Expression };
  byCell: { kind: string };
  call: { args: Expression[]; name: string };
  cell: { mote: Expression };
  cellIndex: { mote: Expression };
  chance: { p: Expression };
  choice: { is: string; param: string };
  cmp: { a: Expression; b: Expression; op: "!=" | "<" | "<=" | "==" | ">" | ">=" };
  cond: { otherwise: Expression; then: Expression; when: Expression };
  contains: { list: Expression; value: Expression };
  coordinate: { at: Expression; axis: Expression };
  count: { kind: string };
  countWhere: { field: string; kind: string; list: Expression; value: Expression };
  false: unknown;
  firstOccupant: { at: Expression; kind: string };
  fractalNoise: { octaves: Expression; point: Expression; seed: Expression };
  infinity: { negative?: true | undefined };
  item: { index: Expression; list: Expression };
  length: { list: Expression };
  local: { name: string };
  math: { fn: MathFunction; x: Expression; y?: Expression | undefined };
  me: unknown;
  minus: { list: Expression; removed: Expression };
  motes: { kind: string };
  neighbours: { of: Expression };
  not: { a: Expression };
  numbers: { items: Expression[] };
  occupantCount: { at: Expression; kind: string };
  occupants: { at: Expression; kind: string };
  of: { field: string; mote: Expression };
  or: { a: Expression; b: Expression };
  param: { name: string };
  pick: { list: Expression };
  pos: { coords: [Expression, ...Expression[]] };
  random: unknown;
  rem: { a: Expression; b: Expression };
  seed: unknown;
  sum: { field: string; kind: string; list: Expression };
  take: { count: Expression; list: Expression };
  tick: unknown;
  total: { field: string; kind: string };
  true: unknown;
  valueNoise: { point: Expression; seed: Expression };
  within: { of: Expression; radius: Expression };
}

/** A value: a number, or a node that reads, computes or draws one. */
export type Expression =
  | number
  | { [K in keyof ExpressionMembers]: { k: K } & ExpressionMembers[K] }[keyof ExpressionMembers];

/** One branch of an `if` block. */
interface Clause {
  body: Statement[];
  when: Expression;
}

/** A field of a spawned mote and the value it starts with. */
interface FieldValue {
  field: string;
  value: Expression;
}

/** The members of each kind of statement node besides its tag `k` and its trivia. */
interface StatementMembers {
  append: { name: string; value: Expression };
  assign: { name: string; value: Expression };
  break: unknown;
  bump: { name: string; value: Expression };
  change: { field: string; mote: Expression; value: Expression };
  comment: { text: string };
  continue: unknown;
  die: { mote: Expression };
  each: { body: Statement[]; list: Expression; var: string };
  if: { clauses: Clause[]; otherwise: Statement[] };
  invoke: { args: Expression[]; name: string };
  let: { name: string; value: Expression };
  move: { to: Expression };
  repeat: { body: Statement[]; count: Expression; var: string };
  repeatUntil: { body: Statement[]; limit: number; until: Expression; var: string };
  set: { field: string; mote: Expression; value: Expression };
  setItem: { index: Expression; name: string; value: Expression };
  spawn: { at: Expression; fields: FieldValue[]; kind: string };
  stop: unknown;
  transfer: { amount: Expression; field: string; from: Expression; kind: string; to: Expression };
}

/** A step of a setup block or a rule. */
export type Statement = {
  [K in keyof StatementMembers]: { k: K; trivia?: Trivia | undefined } & StatementMembers[K];
}[keyof StatementMembers];

/** Each way a schema and its written type can differ makes this `never`: the type of the schema's output must be assignable to the written type and the written type to it. */
type Agrees<Schema, Written> = [Schema] extends [Written]
  ? [Written] extends [Schema]
    ? true
    : never
  : never;
type ExpressionByKind = {
  [N in (typeof expressionNodes)[number] as z.infer<N>["k"]]: z.infer<N>;
};
type StatementByKind = {
  [N in (typeof statementNodes)[number] as z.infer<N>["k"]]: z.infer<N>;
};
/** Fails to compile when an expression node's schema and its written type differ. */
export const EXPRESSION_TYPES_AGREE: {
  [K in keyof ExpressionMembers]: Agrees<ExpressionByKind[K], { k: K } & ExpressionMembers[K]>;
} = {
  all: true,
  and: true,
  arith: true,
  ascending: true,
  at: true,
  below: true,
  best: true,
  byCell: true,
  call: true,
  cell: true,
  cellIndex: true,
  chance: true,
  choice: true,
  cmp: true,
  cond: true,
  contains: true,
  coordinate: true,
  count: true,
  countWhere: true,
  false: true,
  firstOccupant: true,
  fractalNoise: true,
  infinity: true,
  item: true,
  length: true,
  local: true,
  math: true,
  me: true,
  minus: true,
  motes: true,
  neighbours: true,
  not: true,
  numbers: true,
  occupantCount: true,
  occupants: true,
  of: true,
  or: true,
  param: true,
  pick: true,
  pos: true,
  random: true,
  rem: true,
  seed: true,
  sum: true,
  take: true,
  tick: true,
  total: true,
  true: true,
  valueNoise: true,
  within: true,
};
/** Fails to compile when a statement node's schema and its written type differ. */
export const STATEMENT_TYPES_AGREE: {
  [K in keyof StatementMembers]: Agrees<
    StatementByKind[K],
    { k: K; trivia?: Trivia | undefined } & StatementMembers[K]
  >;
} = {
  append: true,
  assign: true,
  break: true,
  bump: true,
  change: true,
  comment: true,
  continue: true,
  die: true,
  each: true,
  if: true,
  invoke: true,
  let: true,
  move: true,
  repeat: true,
  repeatUntil: true,
  set: true,
  setItem: true,
  spawn: true,
  stop: true,
  transfer: true,
};

type ExpressionSchema = z.ZodMiniType<Expression>;
type StatementSchema = z.ZodMiniType<Statement>;
type BodySchema = z.ZodMiniArray<StatementSchema>;

export const paramNode = z.strictObject({ k: z.literal("param"), name: camelName });

/** A test that a choice parameter has a chosen text: true when the parameter's value is that text. */
export const choiceNode = z.strictObject({
  is: singleLine,
  k: z.literal("choice"),
  param: camelName,
});

/** An empty list of the motes of a kind, which `append` adds motes to. */
const motesNode = z.strictObject({ k: z.literal("motes"), kind: identifier });

/** The maths functions of the model API, each taking one number except the ones in `BINARY_MATH`, which take two. */
export const MATH_FUNCTIONS = [
  "abs",
  "ceil",
  "cos",
  "exp",
  "floor",
  "hypot",
  "log",
  "max",
  "min",
  "nearest",
  "pow",
  "sin",
  "sqrt",
] as const;
/** The maths functions that take two numbers. */
export const BINARY_MATH: readonly (typeof MATH_FUNCTIONS)[number][] = [
  "hypot",
  "max",
  "min",
  "pow",
];

const trueNode = z.strictObject({ k: z.literal("true") });

const falseNode = z.strictObject({ k: z.literal("false") });

const localNode = z.strictObject({ k: z.literal("local"), name: identifier });

const meNode = z.strictObject({ k: z.literal("me") });

const ofNode = z.strictObject({
  field: identifier,
  k: z.literal("of"),
  get mote(): ExpressionSchema {
    return expressionSchema();
  },
});

const cellNode = z.strictObject({
  k: z.literal("cell"),
  get mote(): ExpressionSchema {
    return expressionSchema();
  },
});

const cellIndexNode = z.strictObject({
  k: z.literal("cellIndex"),
  get mote(): ExpressionSchema {
    return expressionSchema();
  },
});

const coordinateNode = z.strictObject({
  get at(): ExpressionSchema {
    return expressionSchema();
  },
  get axis(): ExpressionSchema {
    return expressionSchema();
  },
  k: z.literal("coordinate"),
});

const infinityNode = z.strictObject({
  k: z.literal("infinity"),
  negative: z.optional(z.literal(true)),
});

const seedNode = z.strictObject({ k: z.literal("seed") });

const valueNoiseNode = z.strictObject({
  k: z.literal("valueNoise"),
  get point(): ExpressionSchema {
    return expressionSchema();
  },
  get seed(): ExpressionSchema {
    return expressionSchema();
  },
});

const fractalNoiseNode = z.strictObject({
  k: z.literal("fractalNoise"),
  get octaves(): ExpressionSchema {
    return expressionSchema();
  },
  get point(): ExpressionSchema {
    return expressionSchema();
  },
  get seed(): ExpressionSchema {
    return expressionSchema();
  },
});

const atNode = z.strictObject({
  k: z.literal("at"),
  get mote(): ExpressionSchema {
    return expressionSchema();
  },
});

const posNode = z.strictObject({
  get coords(): z.ZodMiniTuple<[ExpressionSchema], ExpressionSchema> {
    return z.tuple([expressionSchema()], expressionSchema());
  },
  k: z.literal("pos"),
});

const neighboursNode = z.strictObject({
  k: z.literal("neighbours"),
  get of(): ExpressionSchema {
    return expressionSchema();
  },
});

const sumNode = z.strictObject({
  field: identifier,
  k: z.literal("sum"),
  kind: identifier,
  get list(): ExpressionSchema {
    return expressionSchema();
  },
});

const countWhereNode = z.strictObject({
  field: identifier,
  k: z.literal("countWhere"),
  kind: identifier,
  get list(): ExpressionSchema {
    return expressionSchema();
  },
  get value(): ExpressionSchema {
    return expressionSchema();
  },
});

const occupantsNode = z.strictObject({
  get at(): ExpressionSchema {
    return expressionSchema();
  },
  k: z.literal("occupants"),
  kind: identifier,
});

const occupantCountNode = z.strictObject({
  get at(): ExpressionSchema {
    return expressionSchema();
  },
  k: z.literal("occupantCount"),
  kind: identifier,
});

const firstOccupantNode = z.strictObject({
  get at(): ExpressionSchema {
    return expressionSchema();
  },
  k: z.literal("firstOccupant"),
  kind: identifier,
});

const withinNode = z.strictObject({
  k: z.literal("within"),
  get of(): ExpressionSchema {
    return expressionSchema();
  },
  get radius(): ExpressionSchema {
    return expressionSchema();
  },
});

const allNode = z.strictObject({ k: z.literal("all"), kind: identifier });

const bestNode = z.strictObject({
  field: identifier,
  k: z.literal("best"),
  kind: identifier,
  get list(): ExpressionSchema {
    return expressionSchema();
  },
});

const randomNode = z.strictObject({ k: z.literal("random") });

const chanceNode = z.strictObject({
  k: z.literal("chance"),
  get p(): ExpressionSchema {
    return expressionSchema();
  },
});

const belowNode = z.strictObject({
  k: z.literal("below"),
  get n(): ExpressionSchema {
    return expressionSchema();
  },
});

const pickNode = z.strictObject({
  k: z.literal("pick"),
  get list(): ExpressionSchema {
    return expressionSchema();
  },
});

const arithNode = z.strictObject({
  get a(): ExpressionSchema {
    return expressionSchema();
  },
  get b(): ExpressionSchema {
    return expressionSchema();
  },
  k: z.literal("arith"),
  op: z.enum(["+", "-", "*", "/"]),
});

const remNode = z.strictObject({
  get a(): ExpressionSchema {
    return expressionSchema();
  },
  get b(): ExpressionSchema {
    return expressionSchema();
  },
  k: z.literal("rem"),
});

const cmpNode = z.strictObject({
  get a(): ExpressionSchema {
    return expressionSchema();
  },
  get b(): ExpressionSchema {
    return expressionSchema();
  },
  k: z.literal("cmp"),
  op: z.enum(["==", "!=", "<", "<=", ">", ">="]),
});

const andNode = z.strictObject({
  get a(): ExpressionSchema {
    return expressionSchema();
  },
  get b(): ExpressionSchema {
    return expressionSchema();
  },
  k: z.literal("and"),
});

const orNode = z.strictObject({
  get a(): ExpressionSchema {
    return expressionSchema();
  },
  get b(): ExpressionSchema {
    return expressionSchema();
  },
  k: z.literal("or"),
});

const notNode = z.strictObject({
  get a(): ExpressionSchema {
    return expressionSchema();
  },
  k: z.literal("not"),
});

const condNode = z.strictObject({
  k: z.literal("cond"),
  get otherwise(): ExpressionSchema {
    return expressionSchema();
  },
  get then(): ExpressionSchema {
    return expressionSchema();
  },
  get when(): ExpressionSchema {
    return expressionSchema();
  },
});

const mathNode = z.strictObject({
  fn: z.enum(MATH_FUNCTIONS),
  k: z.literal("math"),
  get x(): ExpressionSchema {
    return expressionSchema();
  },
  get y(): z.ZodMiniOptional<ExpressionSchema> {
    return z.optional(expressionSchema());
  },
});

const byCellNode = z.strictObject({ k: z.literal("byCell"), kind: identifier });

const numbersNode = z.strictObject({
  get items(): z.ZodMiniArray<ExpressionSchema> {
    return z.array(expressionSchema());
  },
  k: z.literal("numbers"),
});

const lengthNode = z.strictObject({
  k: z.literal("length"),
  get list(): ExpressionSchema {
    return expressionSchema();
  },
});

const itemNode = z.strictObject({
  get index(): ExpressionSchema {
    return expressionSchema();
  },
  k: z.literal("item"),
  get list(): ExpressionSchema {
    return expressionSchema();
  },
});

const ascendingNode = z.strictObject({
  k: z.literal("ascending"),
  get list(): ExpressionSchema {
    return expressionSchema();
  },
});

const takeNode = z.strictObject({
  get count(): ExpressionSchema {
    return expressionSchema();
  },
  k: z.literal("take"),
  get list(): ExpressionSchema {
    return expressionSchema();
  },
});

const minusNode = z.strictObject({
  k: z.literal("minus"),
  get list(): ExpressionSchema {
    return expressionSchema();
  },
  get removed(): ExpressionSchema {
    return expressionSchema();
  },
});

const containsNode = z.strictObject({
  k: z.literal("contains"),
  get list(): ExpressionSchema {
    return expressionSchema();
  },
  get value(): ExpressionSchema {
    return expressionSchema();
  },
});

const callNode = z.strictObject({
  get args(): z.ZodMiniArray<ExpressionSchema> {
    return z.array(expressionSchema());
  },
  k: z.literal("call"),
  name: identifier,
});

const tickNode = z.strictObject({ k: z.literal("tick") });

const countNode = z.strictObject({ k: z.literal("count"), kind: identifier });

const totalNode = z.strictObject({
  field: identifier,
  k: z.literal("total"),
  kind: identifier,
});

const expressionNodes = [
  trueNode,
  falseNode,
  paramNode,
  choiceNode,
  localNode,
  meNode,
  ofNode,
  cellNode,
  cellIndexNode,
  coordinateNode,
  atNode,
  posNode,
  neighboursNode,
  sumNode,
  countWhereNode,
  occupantsNode,
  occupantCountNode,
  firstOccupantNode,
  withinNode,
  allNode,
  byCellNode,
  motesNode,
  bestNode,
  numbersNode,
  lengthNode,
  itemNode,
  ascendingNode,
  takeNode,
  minusNode,
  containsNode,
  callNode,
  randomNode,
  chanceNode,
  belowNode,
  pickNode,
  arithNode,
  remNode,
  cmpNode,
  andNode,
  orNode,
  notNode,
  condNode,
  mathNode,
  infinityNode,
  seedNode,
  valueNoiseNode,
  fractalNoiseNode,
  tickNode,
  countNode,
  totalNode,
] as const;

export const expression: z.ZodMiniType<Expression> = z.union([
  z.number(),
  z.discriminatedUnion("k", expressionNodes),
]);

function expressionSchema(): z.ZodMiniType<Expression> {
  return expression;
}

// Statements.

const clauseNode = z.strictObject({
  get body(): BodySchema {
    return z.array(statementSchema());
  },
  get when(): ExpressionSchema {
    return expressionSchema();
  },
});

const ifNode = z.strictObject({
  get clauses(): z.ZodMiniArray<typeof clauseNode> {
    return z.array(clauseNode).check(z.minLength(1));
  },
  k: z.literal("if"),
  get otherwise(): BodySchema {
    return z.array(statementSchema());
  },
  trivia,
});

const repeatNode = z.strictObject({
  get body(): BodySchema {
    return z.array(statementSchema());
  },
  get count(): ExpressionSchema {
    return expressionSchema();
  },
  k: z.literal("repeat"),
  trivia,
  var: identifier,
});

/** Repeats its body until a condition holds, which is tested before each pass; the body runs at most `limit` times, and a condition still false after that is an error, never a silent exit. */
const repeatUntilNode = z.strictObject({
  get body(): BodySchema {
    return z.array(statementSchema());
  },
  k: z.literal("repeatUntil"),
  limit: z.int().check(z.gte(1), z.lte(MAX_LOOP_COUNT)),
  trivia,
  get until(): ExpressionSchema {
    return expressionSchema();
  },
  var: identifier,
});

const eachNode = z.strictObject({
  get body(): BodySchema {
    return z.array(statementSchema());
  },
  k: z.literal("each"),
  get list(): ExpressionSchema {
    return expressionSchema();
  },
  trivia,
  var: identifier,
});

const letNode = z.strictObject({
  k: z.literal("let"),
  name: identifier,
  trivia,
  get value(): ExpressionSchema {
    return expressionSchema();
  },
});

const assignNode = z.strictObject({
  k: z.literal("assign"),
  name: identifier,
  trivia,
  get value(): ExpressionSchema {
    return expressionSchema();
  },
});

const bumpNode = z.strictObject({
  k: z.literal("bump"),
  name: identifier,
  trivia,
  get value(): ExpressionSchema {
    return expressionSchema();
  },
});

const appendNode = z.strictObject({
  k: z.literal("append"),
  name: identifier,
  trivia,
  get value(): ExpressionSchema {
    return expressionSchema();
  },
});

const setItemNode = z.strictObject({
  get index(): ExpressionSchema {
    return expressionSchema();
  },
  k: z.literal("setItem"),
  name: identifier,
  trivia,
  get value(): ExpressionSchema {
    return expressionSchema();
  },
});

const invokeNode = z.strictObject({
  get args(): z.ZodMiniArray<ExpressionSchema> {
    return z.array(expressionSchema());
  },
  k: z.literal("invoke"),
  name: identifier,
  trivia,
});

/** Ends the rule, the setup or the procedure that holds it, so no later step runs. */
const stopNode = z.strictObject({ k: z.literal("stop"), trivia });

/** Leaves the loop that holds it, the nearest, so no later step of the loop's body runs. */
const breakNode = z.strictObject({ k: z.literal("break"), trivia });

/** Goes on to the next pass of the loop that holds it, the nearest. */
const continueNode = z.strictObject({ k: z.literal("continue"), trivia });

const commentNode = z.strictObject({
  k: z.literal("comment"),
  text: singleLine,
  trivia,
});

const setNode = z.strictObject({
  field: identifier,
  k: z.literal("set"),
  get mote(): ExpressionSchema {
    return expressionSchema();
  },
  trivia,
  get value(): ExpressionSchema {
    return expressionSchema();
  },
});

const changeNode = z.strictObject({
  field: identifier,
  k: z.literal("change"),
  get mote(): ExpressionSchema {
    return expressionSchema();
  },
  trivia,
  get value(): ExpressionSchema {
    return expressionSchema();
  },
});

const dieNode = z.strictObject({
  k: z.literal("die"),
  get mote(): ExpressionSchema {
    return expressionSchema();
  },
  trivia,
});

const fieldValueNode = z.strictObject({
  field: identifier,
  get value(): ExpressionSchema {
    return expressionSchema();
  },
});

const spawnNode = z.strictObject({
  get at(): ExpressionSchema {
    return expressionSchema();
  },
  get fields(): z.ZodMiniArray<typeof fieldValueNode> {
    return z.array(fieldValueNode);
  },
  k: z.literal("spawn"),
  kind: identifier,
  trivia,
});

const moveNode = z.strictObject({
  k: z.literal("move"),
  get to(): ExpressionSchema {
    return expressionSchema();
  },
  trivia,
});

const transferNode = z.strictObject({
  get amount(): ExpressionSchema {
    return expressionSchema();
  },
  field: identifier,
  get from(): ExpressionSchema {
    return expressionSchema();
  },
  k: z.literal("transfer"),
  kind: identifier,
  get to(): ExpressionSchema {
    return expressionSchema();
  },
  trivia,
});

const statementNodes = [
  ifNode,
  repeatNode,
  repeatUntilNode,
  eachNode,
  letNode,
  assignNode,
  bumpNode,
  appendNode,
  setItemNode,
  invokeNode,
  stopNode,
  breakNode,
  continueNode,
  commentNode,
  setNode,
  changeNode,
  dieNode,
  spawnNode,
  moveNode,
  transferNode,
] as const;

export const statement: z.ZodMiniType<Statement> = z.discriminatedUnion("k", statementNodes);

function statementSchema(): z.ZodMiniType<Statement> {
  return statement;
}

/** The tag of an expression node. A bare number is the expression of kind `"number"`. */
export type ExpressionKind = Exclude<Expression, number>["k"] | "number";
/** The tag of a statement node. */
export type StatementKind = Statement["k"];
/** The node of one expression kind, and the node of one statement kind. */
export type ExpressionNode<K extends Exclude<ExpressionKind, "number">> = Extract<
  Expression,
  { readonly k: K }
>;
/** The node of one statement kind. */
export type StatementNode<K extends StatementKind> = Extract<Statement, { readonly k: K }>;

function kindOf<K extends string>(option: {
  readonly shape: { readonly k: z.ZodMiniLiteral<K> };
}): K {
  const [kind] = option.shape.k.def.values;
  if (kind === undefined) {
    throw new Error("a node schema's tag has no value");
  }

  return kind;
}

/** The kinds of expression, read from the schema: `"number"` first, then each node's tag in the order the schema lists them. */
export const EXPRESSION_KINDS: readonly ExpressionKind[] = [
  "number",
  ...expressionNodes.map(kindOf),
];
/** The kinds of statement, read from the schema in the order it lists them. */
export const STATEMENT_KINDS: readonly StatementKind[] = statementNodes.map(kindOf);
