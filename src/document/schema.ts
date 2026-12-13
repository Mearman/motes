import * as z from "zod/mini";
import type { PaletteName } from "@mearman/motes-wasm";
import {
  IDENTIFIER_PATTERN,
  NAME_PATTERN,
  SINGLE_LINE_PATTERN,
  SLUG_PATTERN,
} from "./identifiers.ts";

/** The version of the document format this library writes. Every change to the schema raises it and adds a migration from the version before. */
export const DOCUMENT_VERSION = 1;

/** The largest salt of a setup block: it is XORed with the seed as an unsigned 32-bit integer. */
export const MAX_SALT = 0xff_ff_ff_ff;

/** The palettes a layer may use; the renderer owns their colours. */
export const PALETTES = [
  "binary",
  "categorical",
  "diverging",
  "sequential",
  "terrain",
  "water",
] as const satisfies readonly PaletteName[];

type PaletteCoverage = Exclude<PaletteName, (typeof PALETTES)[number]> extends never ? true : never;
/** Fails to compile when the engine gains a palette this list lacks. */
export const PALETTES_COVER_THE_ENGINE: PaletteCoverage = true;

const identifier = z.string().check(z.regex(IDENTIFIER_PATTERN));
/** The name of a parameter or a metric. */
const camelName = z.string().check(z.regex(NAME_PATTERN));
const slug = z.string().check(z.regex(SLUG_PATTERN));
const singleLine = z.string().check(z.regex(SINGLE_LINE_PATTERN));
const count = z.int().check(z.gte(0));
const palette = z.enum(PALETTES);
/** A value a choice parameter may take, as in the engine: a number or a string. */
const parameterValue = z.union([z.number(), z.string()]);
const neighbourhood = z.enum(["moore", "von-neumann"]);
const range = z.union([z.tuple([z.number(), z.number()]), z.literal("auto")]);

/**
 * What a source file keeps beside the meaning of a statement or declaration, so a comment or a blank line survives every direction: `c` the comment lines above it, `b` the count of blank lines before it, `t` a comment after it on the same line.
 */
export const triviaSchema = z.strictObject({
  b: z.optional(count),
  c: z.optional(z.array(singleLine)),
  t: z.optional(singleLine),
});
const trivia = z.optional(triviaSchema);

// Expressions. A number is its own node; every other node is an object tagged by `k`. The nodes are objects rather than tagged tuples because `discriminatedUnion` takes objects only, and it is what lets a diagnostic name the one member of one node that is wrong. A node refers to `expression` or `statement` from a getter, the one form of self-reference zod keeps typed.

// The recursive types are written out because a schema that refers to itself cannot give its type through a declaration file (the compiler would have to print a type that grows with every level). The schema is still what validates, and the checks below fail the build when a node's schema and its entry here differ in either direction, so the two cannot drift apart.

type MathFunction = (typeof MATH_FUNCTIONS)[number];

/** The members of each kind of expression node besides its tag `k`; `unknown` is a node with no members, which intersects with the tag to the tag alone. */
interface ExpressionMembers {
  all: { kind: string };
  and: { a: Expression; b: Expression };
  arith: { a: Expression; b: Expression; op: "*" | "+" | "-" | "/" };
  at: { mote: Expression };
  below: { n: Expression };
  best: { field: string; kind: string; list: Expression };
  cell: { mote: Expression };
  chance: { p: Expression };
  cmp: { a: Expression; b: Expression; op: "!=" | "<" | "<=" | "==" | ">" | ">=" };
  cond: { otherwise: Expression; then: Expression; when: Expression };
  count: { kind: string };
  countWhere: { field: string; kind: string; list: Expression; value: Expression };
  false: unknown;
  firstOccupant: { at: Expression; kind: string };
  local: { name: string };
  math: { fn: MathFunction; x: Expression; y?: Expression | undefined };
  me: unknown;
  neighbours: { of: Expression };
  not: { a: Expression };
  occupantCount: { at: Expression; kind: string };
  occupants: { at: Expression; kind: string };
  of: { field: string; mote: Expression };
  or: { a: Expression; b: Expression };
  param: { name: string };
  pick: { list: Expression };
  pos: { coords: [Expression, ...Expression[]] };
  random: unknown;
  rem: { a: Expression; b: Expression };
  sum: { field: string; kind: string; list: Expression };
  tick: unknown;
  total: { field: string; kind: string };
  true: unknown;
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
  assign: { name: string; value: Expression };
  bump: { name: string; value: Expression };
  change: { field: string; mote: Expression; value: Expression };
  comment: { text: string };
  die: { mote: Expression };
  each: { body: Statement[]; list: Expression; var: string };
  if: { clauses: Clause[]; otherwise: Statement[] };
  let: { name: string; value: Expression };
  move: { to: Expression };
  repeat: { body: Statement[]; count: Expression; var: string };
  set: { field: string; mote: Expression; value: Expression };
  spawn: { at: Expression; fields: FieldValue[]; kind: string };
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
  at: true,
  below: true,
  best: true,
  cell: true,
  chance: true,
  cmp: true,
  cond: true,
  count: true,
  countWhere: true,
  false: true,
  firstOccupant: true,
  local: true,
  math: true,
  me: true,
  neighbours: true,
  not: true,
  occupantCount: true,
  occupants: true,
  of: true,
  or: true,
  param: true,
  pick: true,
  pos: true,
  random: true,
  rem: true,
  sum: true,
  tick: true,
  total: true,
  true: true,
  within: true,
};
/** Fails to compile when a statement node's schema and its written type differ. */
export const STATEMENT_TYPES_AGREE: {
  [K in keyof StatementMembers]: Agrees<
    StatementByKind[K],
    { k: K; trivia?: Trivia | undefined } & StatementMembers[K]
  >;
} = {
  assign: true,
  bump: true,
  change: true,
  comment: true,
  die: true,
  each: true,
  if: true,
  let: true,
  move: true,
  repeat: true,
  set: true,
  spawn: true,
  transfer: true,
};

type ExpressionSchema = z.ZodMiniType<Expression>;
type StatementSchema = z.ZodMiniType<Statement>;
type BodySchema = z.ZodMiniArray<StatementSchema>;

const paramNode = z.strictObject({ k: z.literal("param"), name: camelName });

/** The maths functions of the model API, each taking one number except the ones in `BINARY_MATH`, which take two. */
export const MATH_FUNCTIONS = [
  "abs",
  "ceil",
  "cos",
  "floor",
  "hypot",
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
  localNode,
  meNode,
  ofNode,
  cellNode,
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
  bestNode,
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
  tickNode,
  countNode,
  totalNode,
] as const;

const expression: z.ZodMiniType<Expression> = z.union([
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
  eachNode,
  letNode,
  assignNode,
  bumpNode,
  commentNode,
  setNode,
  changeNode,
  dieNode,
  spawnNode,
  moveNode,
  transferNode,
] as const;

const statement: z.ZodMiniType<Statement> = z.discriminatedUnion("k", statementNodes);

function statementSchema(): z.ZodMiniType<Statement> {
  return statement;
}

// Declarations: one schema per kind of declaration, keyed by the kind the block language shows. The document is composed from these, so the key set is the list of declaration kinds.

const sizeSchema = z.union([z.int().check(z.gte(1)), paramNode]);
const modelSchema = z.strictObject({
  name: slug,
  title: z.optional(singleLine),
});
const parameterSchema = z.discriminatedUnion("t", [
  z.strictObject({
    def: z.int(),
    id: camelName,
    max: z.int(),
    min: z.int(),
    t: z.literal("int"),
    trivia,
    unit: z.optional(singleLine),
  }),
  z.strictObject({
    def: z.number(),
    id: camelName,
    max: z.number(),
    min: z.number(),
    scale: z.optional(z.enum(["linear", "log"])),
    t: z.literal("real"),
    trivia,
    unit: z.optional(singleLine),
  }),
  z.strictObject({
    choices: z.array(parameterValue).check(z.minLength(1)),
    def: parameterValue,
    id: camelName,
    t: z.literal("choice"),
    trivia,
  }),
]);
const spaceSchema = z.strictObject({
  edge: z.enum(["torus", "bounded"]),
  nbr: z.union([neighbourhood, paramNode]),
  sizes: z.array(sizeSchema).check(z.minLength(1)),
  trivia,
});
const fieldSchema = z.discriminatedUnion("t", [
  z.strictObject({
    id: identifier,
    init: z.number(),
    t: z.enum(["u8", "i32", "f64"]),
    trivia,
  }),
  z.strictObject({
    exp: z.int(),
    id: identifier,
    init: z.number(),
    t: z.literal("conserved"),
    trivia,
  }),
]);
const kindSchema = z.strictObject({
  fields: z.array(fieldSchema),
  id: identifier,
  patch: z.boolean(),
  trivia,
});
const setupSchema = z.strictObject({
  body: z.array(statement),
  salt: z.int().check(z.gte(0), z.lte(MAX_SALT)),
  trivia,
});
const ruleSchema = z.strictObject({
  body: z.array(statement),
  mode: z.enum(["sync", "seq"]),
  name: slug,
  on: identifier,
  trivia,
});
const metricSchema = z.strictObject({
  e: expression,
  id: camelName,
  trivia,
});
const layerSchema = z.strictObject({
  field: identifier,
  kind: identifier,
  label: singleLine,
  palette,
  range,
  trivia,
});
const agentLayerSchema = z.strictObject({
  colour: z.discriminatedUnion("by", [
    z.strictObject({ by: z.literal("class"), class: count }),
    z.strictObject({ by: z.literal("field"), field: identifier, palette, range }),
  ]),
  heading: z.optional(z.array(identifier).check(z.minLength(1))),
  kind: identifier,
  label: singleLine,
  size: z.optional(z.strictObject({ field: identifier, range })),
  trivia,
});

/** The schema of each declaration of a document, by the kind of block that declares it. */
export const declarationSchemas = {
  agentLayer: agentLayerSchema,
  field: fieldSchema,
  kind: kindSchema,
  layer: layerSchema,
  metric: metricSchema,
  model: modelSchema,
  parameter: parameterSchema,
  rule: ruleSchema,
  setup: setupSchema,
  space: spaceSchema,
} as const;

/** Where a hat block sits on the workspace; the printers and the hash ignore it. */
const positionSchema = z.strictObject({ x: z.number(), y: z.number() });

/**
 * The document: the one thing that is saved or shared. `MotesDocument`, the validator and the JSON Schema all come from this definition; only the recursive types of statements and expressions are written out beside it and checked against it. Structural errors are the schema's; the rules that need the document's own names and types (scopes, modes, field existence) are the validator's.
 */
export const documentSchema = z.strictObject({
  agentLayers: z.array(agentLayerSchema),
  kinds: z.array(kindSchema),
  layers: z.array(layerSchema),
  metrics: z.array(metricSchema),
  name: modelSchema.shape.name,
  params: z.array(parameterSchema),
  rules: z.array(ruleSchema),
  setup: setupSchema,
  space: spaceSchema,
  title: modelSchema.shape.title,
  ui: z.optional(z.record(z.string(), positionSchema)),
  v: z.literal(DOCUMENT_VERSION),
});

/** The motes document. */
export type MotesDocument = z.infer<typeof documentSchema>;
/** The comment lines and blank lines kept beside a statement or declaration. */
export type Trivia = z.infer<typeof triviaSchema>;
/** A parameter declaration. */
export type Parameter = z.infer<typeof parameterSchema>;
/** The space declaration. */
export type Space = z.infer<typeof spaceSchema>;
/** A kind declaration: patches (anchored) or agents (free). */
export type Kind = z.infer<typeof kindSchema>;
/** A field of a kind. */
export type Field = z.infer<typeof fieldSchema>;
/** The setup block. */
export type Setup = z.infer<typeof setupSchema>;
/** A rule. */
export type Rule = z.infer<typeof ruleSchema>;
/** A metric. */
export type Metric = z.infer<typeof metricSchema>;
/** A patch layer. */
export type Layer = z.infer<typeof layerSchema>;
/** An agent layer. */
export type AgentLayer = z.infer<typeof agentLayerSchema>;

/** The tag of an expression node. A bare number is the expression of kind `"number"`. */
export type ExpressionKind = Exclude<Expression, number>["k"] | "number";
/** The tag of a statement node. */
export type StatementKind = Statement["k"];
/** The kind of a declaration. */
export type DeclarationKind = keyof typeof declarationSchemas;
/** Every kind of block. */
export type BlockKind = ExpressionKind | StatementKind | DeclarationKind;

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

function isDeclarationKind(key: string): key is DeclarationKind {
  return Object.hasOwn(declarationSchemas, key);
}

/** The kinds of declaration, read from the schema: the keys of `declarationSchemas`. */
export const DECLARATION_KINDS: readonly DeclarationKind[] =
  Object.keys(declarationSchemas).filter(isDeclarationKind);
