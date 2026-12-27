import type * as z from "zod/mini";
import type { Trivia } from "./schema-primitives.ts";
import type { NodeSchemas } from "./schema-nodes.ts";
import type { ExpressionMembers, StatementMembers } from "./schema-types.ts";

// The checks that each node's schema and its written type agree, which fail the build when they differ in either direction.

/** Each way a schema and its written type can differ makes this `never`: the type of the schema's output must be assignable to the written type and the written type to it. */
type Agrees<Schema, Written> = [Schema] extends [Written]
  ? [Written] extends [Schema]
    ? true
    : never
  : never;
type ExpressionByKind = {
  [N in NodeSchemas["expressions"] as z.infer<N>["k"]]: z.infer<N>;
};
type StatementByKind = {
  [N in NodeSchemas["statements"] as z.infer<N>["k"]]: z.infer<N>;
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
  const: true,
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
  lightDelay: true,
  linkDelays: true,
  linkTargets: true,
  local: true,
  math: true,
  me: true,
  meanNearestNeighbour: true,
  minus: true,
  moteAt: true,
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
  orbitPosition: true,
  param: true,
  pick: true,
  pos: true,
  random: true,
  received: true,
  rem: true,
  seed: true,
  slot: true,
  sum: true,
  take: true,
  tick: true,
  total: true,
  true: true,
  valueNoise: true,
  near: true,
  within: true,
  woken: true,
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
  clearDrawing: true,
  comment: true,
  continue: true,
  die: true,
  each: true,
  emit: true,
  focus: true,
  if: true,
  invoke: true,
  let: true,
  move: true,
  penColour: true,
  penDown: true,
  penUp: true,
  penWidth: true,
  repeat: true,
  repeatUntil: true,
  set: true,
  setItem: true,
  spawn: true,
  stop: true,
  transfer: true,
  watermark: true,
};
