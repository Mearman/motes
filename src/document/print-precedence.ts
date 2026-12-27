import type { Expression, ExpressionKind } from "./schema-nodes.ts";

/** The languages the document prints to. */
export type Language = "python" | "typescript";

/** The binding strength of an operator in one language, from the loosest to the tightest. */
const LEVEL = {
  additive: 6,
  and: 3,
  atom: 10,
  comparison: 5,
  conditional: 1,
  multiplicative: 7,
  not: 4,
  or: 2,
  unary: 8,
} as const;

/** The binding strength of a printed form in each language. */
interface Binding {
  readonly python: number;
  readonly typescript: number;
}

const BOTH = (level: number): Binding => ({ python: level, typescript: level });
const ATOM = BOTH(LEVEL.atom);

/** The strength an operand needs to stand in a slot without parentheses, and the kind of operand that always takes them. */
export interface Slot {
  /** The kind of operand that is parenthesised whatever its strength: `and` under `or` and `or` under `and` mix in one condition, and a reader should never need the precedence rules to see which binds. */
  readonly avoid?: "and" | "or";
  /** The least strength an operand may have. */
  readonly min: number;
}

/**
 * The one table of how tightly each printed form binds, in both languages, which decides every parenthesis. A form that is a call or a name binds as an atom; `not` is a prefix operator that binds below comparison in Python and above it in TypeScript; remainder is the operator `%` in TypeScript and a call of `fmod` in Python, and division is the operator `/` in TypeScript and a call of `divide` in Python, where `/` raises on a zero divisor.
 */
export const PRECEDENCE: Readonly<Record<Exclude<ExpressionKind, "arith" | "number">, Binding>> = {
  all: ATOM,
  and: BOTH(LEVEL.and),
  ascending: ATOM,
  at: ATOM,
  below: ATOM,
  best: ATOM,
  byCell: ATOM,
  call: ATOM,
  cell: ATOM,
  cellIndex: ATOM,
  cellOf: ATOM,
  cellsWithin: ATOM,
  centreOf: ATOM,
  chance: ATOM,
  choice: BOTH(LEVEL.comparison),
  cmp: BOTH(LEVEL.comparison),
  cond: BOTH(LEVEL.conditional),
  contains: ATOM,
  coordinate: ATOM,
  count: ATOM,
  countWhere: ATOM,
  false: ATOM,
  firstOccupant: ATOM,
  fractalNoise: ATOM,
  groupSizes: ATOM,
  infinity: ATOM,
  item: ATOM,
  length: ATOM,
  lightDelay: ATOM,
  linkDelays: ATOM,
  linkTargets: ATOM,
  local: ATOM,
  math: ATOM,
  me: ATOM,
  meanNearestNeighbour: ATOM,
  minus: ATOM,
  moteAt: ATOM,
  motes: ATOM,
  neighbours: ATOM,
  neighboursOf: ATOM,
  not: { python: LEVEL.not, typescript: LEVEL.unary },
  numbers: ATOM,
  occupantCount: ATOM,
  occupants: ATOM,
  occupantsAt: ATOM,
  of: ATOM,
  or: BOTH(LEVEL.or),
  orbitPosition: ATOM,
  const: ATOM,
  param: ATOM,
  pick: ATOM,
  pos: ATOM,
  random: ATOM,
  received: ATOM,
  rem: { python: LEVEL.atom, typescript: LEVEL.multiplicative },
  seed: ATOM,
  slot: ATOM,
  sum: ATOM,
  take: ATOM,
  tick: ATOM,
  total: ATOM,
  true: ATOM,
  valueNoise: ATOM,
  near: ATOM,
  within: ATOM,
  woken: ATOM,
};

/** The strength of each arithmetic operator in each language. */
export const ARITHMETIC_PRECEDENCE: Readonly<Record<"*" | "+" | "-" | "/", Binding>> = {
  "*": BOTH(LEVEL.multiplicative),
  "+": BOTH(LEVEL.additive),
  "-": BOTH(LEVEL.additive),
  "/": { python: LEVEL.atom, typescript: LEVEL.multiplicative },
};

/** The strength of a negative number and of negative infinity, which print with a sign. */
const NEGATIVE = BOTH(LEVEL.unary);

/** The levels, for the operand slots of the printers. */
export const LEVELS = LEVEL;

/**
 * How tightly an expression binds when printed.
 * @param node - The expression.
 * @param language - The language it prints in.
 * @returns The level; a name, a call or a literal is the tightest.
 */
export function precedenceOf(node: Expression, language: Language): number {
  if (typeof node === "number") {
    return (Object.is(node, -0) || node < 0 ? NEGATIVE : ATOM)[language];
  }
  if (node.k === "arith") {
    return ARITHMETIC_PRECEDENCE[node.op][language];
  }
  if (node.k === "infinity" && node.negative === true) {
    return NEGATIVE[language];
  }

  return PRECEDENCE[node.k][language];
}

/**
 * The slot of the left operand of a left-associative operator: it may bind as loosely as the operator.
 * @param level - The operator's level.
 * @returns The slot.
 */
export function leftOperand(level: number): Slot {
  return { min: level };
}

/**
 * The slot of the right operand of a left-associative operator: it must bind tighter, or `a - (b - c)` would read as `(a - b) - c`.
 * @param level - The operator's level.
 * @returns The slot.
 */
export function rightOperand(level: number): Slot {
  return { min: level + 1 };
}

/** The slot of a value that stands alone: an argument, a statement's value, a reporter's body. */
export const ANYWHERE: Slot = { min: 0 };

/** The slot of the thing a member or a call is read from: a name or a call, never an operator. */
export const MEMBER_BASE: Slot = { min: LEVEL.atom };
