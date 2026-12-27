import type { Expression, Statement } from "./schema-nodes.ts";

/** The maths functions of the model API, each taking one number except the ones in `BINARY_MATH`, which take two. `xor` is the exclusive or of two whole numbers as unsigned 32-bit integers, which combines a seed with a salt. */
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
  "xor",
] as const;
/** The maths functions that take two numbers. */
export const BINARY_MATH: readonly (typeof MATH_FUNCTIONS)[number][] = [
  "hypot",
  "max",
  "min",
  "pow",
  "xor",
];

type MathFunction = (typeof MATH_FUNCTIONS)[number];

/** The members of each kind of expression node besides its tag `k`; `unknown` is a node with no members, which intersects with the tag to the tag alone. */
export interface ExpressionMembers {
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
  cellOf: { point: Expression };
  cellsWithin: { cell: Expression; radius: Expression };
  centreOf: { cell: Expression };
  chance: { p: Expression };
  choice: { is: string; param: string };
  cmp: { a: Expression; b: Expression; op: "!=" | "<" | "<=" | "==" | ">" | ">=" };
  cond: { otherwise: Expression; then: Expression; when: Expression };
  const: { name: string };
  contains: { list: Expression; value: Expression };
  coordinate: { at: Expression; axis: Expression };
  count: { kind: string };
  countWhere: { field: string; kind: string; list: Expression; value: Expression };
  false: unknown;
  firstOccupant: { at: Expression; kind: string };
  fractalNoise: { octaves: Expression; point: Expression; seed: Expression };
  groupSizes: { link: Expression; list: Expression; size: Expression };
  infinity: { negative?: true | undefined };
  item: { index: Expression; list: Expression };
  length: { list: Expression };
  lightDelay: { from: Expression; to: Expression };
  linkDelays: { channel: Expression };
  linkTargets: { channel: Expression };
  local: { name: string };
  math: { fn: MathFunction; x: Expression; y?: Expression | undefined };
  me: unknown;
  meanNearestNeighbour: { list: Expression; size: Expression };
  minus: { list: Expression; removed: Expression };
  moteAt: { kind: string; slot: Expression };
  motes: { kind: string };
  near: { kind: string; of: Expression; radius: Expression };
  neighbours: { of: Expression };
  neighboursOf: { cell: Expression };
  not: { a: Expression };
  numbers: { items: Expression[] };
  occupantCount: { at: Expression; kind: string };
  occupants: { at: Expression; kind: string };
  occupantsAt: { cell: Expression; kind: string };
  of: { field: string; mote: Expression };
  or: { a: Expression; b: Expression };
  orbitPosition: { cell: Expression };
  param: { name: string };
  pick: { list: Expression };
  pos: { coords: [Expression, ...Expression[]] };
  random: unknown;
  received: { channel: Expression };
  rem: { a: Expression; b: Expression };
  seed: unknown;
  slot: { mote: Expression };
  sum: { field: string; kind: string; list: Expression };
  take: { count: Expression; list: Expression };
  tick: unknown;
  total: { field: string; kind: string };
  true: unknown;
  valueNoise: { point: Expression; seed: Expression };
  within: { of: Expression; radius: Expression };
  woken: { kind: string };
}

/** A value: a number, or a node that reads, computes or draws one. */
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
export interface StatementMembers {
  append: { name: string; value: Expression };
  assign: { name: string; value: Expression };
  break: unknown;
  bump: { name: string; value: Expression };
  change: { field: string; mote: Expression; value: Expression };
  comment: { text: string };
  clearDrawing: { mote: Expression };
  continue: unknown;
  die: { mote: Expression };
  each: { body: Statement[]; list: Expression; var: string };
  emit: {
    arrives: Expression;
    channel: Expression;
    kind: Expression;
    source: Expression;
    target: Expression;
    value: Expression;
  };
  focus: { at: Expression; id: Expression; radius: Expression };
  if: { clauses: Clause[]; otherwise: Statement[] };
  invoke: { args: Expression[]; name: string };
  let: { name: string; value: Expression };
  move: { to: Expression };
  penColour: { colour: Expression; mote: Expression };
  penDown: { mote: Expression };
  penUp: { mote: Expression };
  penWidth: { mote: Expression; width: Expression };
  repeat: { body: Statement[]; count: Expression; var: string };
  repeatUntil: { body: Statement[]; limit: number; until: Expression; var: string };
  set: { field: string; mote: Expression; value: Expression };
  setItem: { index: Expression; name: string; value: Expression };
  spawn: { at: Expression; fields: FieldValue[]; kind: string };
  stop: unknown;
  transfer: { amount: Expression; field: string; from: Expression; kind: string; to: Expression };
  watermark: { cell: Expression; kind: string; tick: Expression };
}
