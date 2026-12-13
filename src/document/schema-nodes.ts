import * as z from "zod/mini";
import { MAX_LOOP_COUNT } from "./loop-bounds.ts";
import { camelName, identifier, singleLine, trivia } from "./schema-primitives.ts";
import { MATH_FUNCTIONS } from "./schema-types.ts";
import type { ExpressionMembers, StatementMembers } from "./schema-types.ts";
import type { Trivia } from "./schema-primitives.ts";

// Expressions. A number is its own node; every other node is an object tagged by `k`. The nodes are objects rather than tagged tuples because `discriminatedUnion` takes objects only, and it is what lets a diagnostic name the one member of one node that is wrong. A node refers to `expression` or `statement` from a getter, the one form of self-reference zod keeps typed.

// The recursive types are written out because a schema that refers to itself cannot give its type through a declaration file (the compiler would have to print a type that grows with every level). The schema is still what validates, and the checks below fail the build when a node's schema and its entry here differ in either direction, so the two cannot drift apart.

export type Expression =
  | number
  | { [K in keyof ExpressionMembers]: { k: K } & ExpressionMembers[K] }[keyof ExpressionMembers];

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
  cellOf: true,
  cellsWithin: true,
  centreOf: true,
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
  groupSizes: true,
  infinity: true,
  item: true,
  length: true,
  local: true,
  math: true,
  me: true,
  meanNearestNeighbour: true,
  minus: true,
  motes: true,
  neighbours: true,
  neighboursOf: true,
  not: true,
  numbers: true,
  occupantCount: true,
  occupants: true,
  occupantsAt: true,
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

const cellOfNode = z.strictObject({
  get point(): ExpressionSchema {
    return expressionSchema();
  },
  k: z.literal("cellOf"),
});

const cellsWithinNode = z.strictObject({
  get cell(): ExpressionSchema {
    return expressionSchema();
  },
  get radius(): ExpressionSchema {
    return expressionSchema();
  },
  k: z.literal("cellsWithin"),
});

const centreOfNode = z.strictObject({
  get cell(): ExpressionSchema {
    return expressionSchema();
  },
  k: z.literal("centreOf"),
});

const groupSizesNode = z.strictObject({
  get link(): ExpressionSchema {
    return expressionSchema();
  },
  get list(): ExpressionSchema {
    return expressionSchema();
  },
  get size(): ExpressionSchema {
    return expressionSchema();
  },
  k: z.literal("groupSizes"),
});

const meanNearestNeighbourNode = z.strictObject({
  get list(): ExpressionSchema {
    return expressionSchema();
  },
  get size(): ExpressionSchema {
    return expressionSchema();
  },
  k: z.literal("meanNearestNeighbour"),
});

const neighboursOfNode = z.strictObject({
  get cell(): ExpressionSchema {
    return expressionSchema();
  },
  k: z.literal("neighboursOf"),
});

const occupantsAtNode = z.strictObject({
  get cell(): ExpressionSchema {
    return expressionSchema();
  },
  kind: identifier,
  k: z.literal("occupantsAt"),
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
  cellOfNode,
  cellsWithinNode,
  centreOfNode,
  groupSizesNode,
  meanNearestNeighbourNode,
  neighboursOfNode,
  occupantsAtNode,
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
