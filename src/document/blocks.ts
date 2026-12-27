import { DECLARATION_KINDS } from "./schema.ts";
import { EXPRESSION_KINDS, STATEMENT_KINDS } from "./schema-nodes.ts";
import type { BlockKind } from "./schema.ts";

/** The categories of the block language, as the toolbox lists them. */
export type BlockCategory =
  | "Agents and patches"
  | "Control"
  | "Lists"
  | "Metrics"
  | "Model"
  | "Neighbours"
  | "Operators"
  | "Random"
  | "Routines";

/** What the block language says about one kind of block. */
export interface BlockInfo {
  /** The toolbox category. */
  readonly category: BlockCategory;
  /** The number of the block's row in the design's block table (issue 110, section A), with rows 48 to 56 the blocks that `docs/document.md` adds to it; a row may hold several kinds (the three occupant blocks share row 28), and row 18 has none of its own because writing to another mote is the `set` or `change` block of row 16. */
  readonly row: number;
}

/** Whether a block is a declaration of the document, a step of a body or a value. */
export type BlockForm = "declaration" | "expression" | "statement";

/** One kind of block with its form. */
export interface BlockKindEntry {
  /** The kind. */
  readonly kind: BlockKind;
  /** The form. */
  readonly form: BlockForm;
}

/**
 * The category and table row of every kind of block. The type is a mapped type over the kinds the schema defines, so a kind the schema adds without an entry here fails to compile, and so does an entry for a kind it lacks.
 */
export const BLOCK_CATALOGUE: Readonly<Record<BlockKind, BlockInfo>> = {
  agentLayer: { category: "Metrics", row: 10 },
  all: { category: "Neighbours", row: 30 },
  and: { category: "Operators", row: 39 },
  append: { category: "Lists", row: 45 },
  arith: { category: "Operators", row: 36 },
  ascending: { category: "Lists", row: 45 },
  assign: { category: "Control", row: 14 },
  at: { category: "Agents and patches", row: 22 },
  below: { category: "Random", row: 34 },
  best: { category: "Neighbours", row: 31 },
  break: { category: "Control", row: 12 },
  bump: { category: "Control", row: 14 },
  byCell: { category: "Neighbours", row: 44 },
  call: { category: "Routines", row: 46 },
  cell: { category: "Agents and patches", row: 22 },
  cellIndex: { category: "Agents and patches", row: 22 },
  cellOf: { category: "Neighbours", row: 44 },
  cellsWithin: { category: "Neighbours", row: 44 },
  centreOf: { category: "Neighbours", row: 44 },
  groupSizes: { category: "Neighbours", row: 44 },
  meanNearestNeighbour: { category: "Neighbours", row: 44 },
  neighboursOf: { category: "Neighbours", row: 44 },
  occupantsAt: { category: "Neighbours", row: 44 },
  chance: { category: "Random", row: 33 },
  change: { category: "Agents and patches", row: 16 },
  choice: { category: "Operators", row: 38 },
  cmp: { category: "Operators", row: 38 },
  comment: { category: "Control", row: 15 },
  cond: { category: "Operators", row: 40 },
  const: { category: "Operators", row: 56 },
  constant: { category: "Model", row: 56 },
  continue: { category: "Control", row: 12 },
  contains: { category: "Lists", row: 45 },
  coordinate: { category: "Agents and patches", row: 23 },
  count: { category: "Metrics", row: 43 },
  countWhere: { category: "Neighbours", row: 27 },
  die: { category: "Agents and patches", row: 19 },
  each: { category: "Control", row: 13 },
  false: { category: "Operators", row: 42 },
  field: { category: "Model", row: 5 },
  firstOccupant: { category: "Neighbours", row: 28 },
  fractalNoise: { category: "Operators", row: 47 },
  if: { category: "Control", row: 11 },
  infinity: { category: "Operators", row: 41 },
  invoke: { category: "Routines", row: 46 },
  item: { category: "Lists", row: 45 },
  kind: { category: "Model", row: 4 },
  layer: { category: "Metrics", row: 9 },
  length: { category: "Lists", row: 45 },
  let: { category: "Control", row: 14 },
  local: { category: "Operators", row: 42 },
  math: { category: "Operators", row: 41 },
  me: { category: "Agents and patches", row: 17 },
  metric: { category: "Metrics", row: 8 },
  minus: { category: "Lists", row: 45 },
  model: { category: "Model", row: 1 },
  motes: { category: "Lists", row: 45 },
  move: { category: "Agents and patches", row: 21 },
  neighbours: { category: "Neighbours", row: 25 },
  not: { category: "Operators", row: 39 },
  number: { category: "Operators", row: 42 },
  numbers: { category: "Lists", row: 45 },
  occupantCount: { category: "Neighbours", row: 28 },
  occupants: { category: "Neighbours", row: 28 },
  of: { category: "Agents and patches", row: 17 },
  or: { category: "Operators", row: 39 },
  param: { category: "Operators", row: 42 },
  parameter: { category: "Model", row: 2 },
  pick: { category: "Random", row: 35 },
  pos: { category: "Agents and patches", row: 23 },
  random: { category: "Random", row: 32 },
  rem: { category: "Operators", row: 37 },
  repeat: { category: "Control", row: 12 },
  repeatUntil: { category: "Control", row: 12 },
  routine: { category: "Routines", row: 46 },
  rule: { category: "Model", row: 7 },
  set: { category: "Agents and patches", row: 16 },
  seed: { category: "Metrics", row: 43 },
  setItem: { category: "Lists", row: 45 },
  setup: { category: "Model", row: 6 },
  space: { category: "Model", row: 3 },
  spawn: { category: "Agents and patches", row: 20 },
  stop: { category: "Control", row: 12 },
  sum: { category: "Neighbours", row: 26 },
  take: { category: "Lists", row: 45 },
  tick: { category: "Metrics", row: 43 },
  total: { category: "Metrics", row: 43 },
  transfer: { category: "Agents and patches", row: 24 },
  true: { category: "Operators", row: 42 },
  valueNoise: { category: "Operators", row: 47 },
  within: { category: "Neighbours", row: 29 },
  near: { category: "Neighbours", row: 29 },
  tier: { category: "Model", row: 48 },
  coupling: { category: "Model", row: 49 },
  watermark: { category: "Model", row: 49 },
  projection: { category: "Metrics", row: 55 },
  focus: { category: "Model", row: 50 },
  emit: { category: "Neighbours", row: 51 },
  received: { category: "Neighbours", row: 51 },
  linkTargets: { category: "Neighbours", row: 52 },
  linkDelays: { category: "Neighbours", row: 52 },
  lightDelay: { category: "Neighbours", row: 53 },
  orbitPosition: { category: "Neighbours", row: 53 },
  woken: { category: "Metrics", row: 50 },
  moteAt: { category: "Agents and patches", row: 22 },
  slot: { category: "Agents and patches", row: 22 },
  penDown: { category: "Agents and patches", row: 54 },
  penUp: { category: "Agents and patches", row: 54 },
  penColour: { category: "Agents and patches", row: 54 },
  penWidth: { category: "Agents and patches", row: 54 },
  clearDrawing: { category: "Agents and patches", row: 54 },
};

/** Every kind of block with its form, read from the schema: declarations, then statements, then expressions. This is the list per-kind tests are generated from. */
export const BLOCK_KINDS: readonly BlockKindEntry[] = [
  ...DECLARATION_KINDS.map((kind): BlockKindEntry => ({ form: "declaration", kind })),
  ...STATEMENT_KINDS.map((kind): BlockKindEntry => ({ form: "statement", kind })),
  ...EXPRESSION_KINDS.map((kind): BlockKindEntry => ({ form: "expression", kind })),
];
