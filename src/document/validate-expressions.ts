import { BINARY_MATH } from "./schema-types.ts";
import { callUses, checkUses } from "./validate-places.ts";
import { DRAWING, PURE_EXPRESSIONS } from "./validate-routines.ts";
import {
  CONDITION,
  NUMBER,
  NUMBERS,
  POSITION,
  axesText,
  declaredTy,
  describe,
  expect,
  fieldNamed,
  holdsAxes,
  kindNamed,
  patchKind,
  same,
  tierOf,
} from "./validate-context.ts";
import type { DocumentPath } from "./diagnostics.ts";
import type { Kind, RoutineParameter } from "./schema.ts";
import type { Expression, ExpressionKind, ExpressionNode } from "./schema-nodes.ts";
import type { Context, ListTy, MoteTy, Site, Ty } from "./validate-context.ts";

/** Why a constant cannot be read where it is: it is the one being worked out, it is declared below that one, or there is none by the name. */
function missingConstant(name: string, c: Context): string {
  const { checking } = c.model;
  if (checking?.below.has(name) !== true) {
    return `No constant is named ${name}.`;
  }

  return name === checking.name
    ? `The constant ${name} reads itself.`
    : `The constant ${name} is declared below ${checking.name}, which reads it; move it above.`;
}

/** The blocks that read the signals and links of the visited mote's cell, which exist only while a rule visits it. */
const RULE_ONLY: ReadonlySet<ExpressionKind> = new Set<ExpressionKind>([
  "linkDelays",
  "linkTargets",
  "received",
]);

/**
 * Checks that the block is in a rule, which the signals and links of a cell are read in.
 * @param kind - The block's kind.
 * @param path - Its path.
 * @param c - The context.
 */
function inRule(kind: string, path: DocumentPath, c: Context): void {
  if (c.visited === undefined || c.mode === "setup") {
    c.report(
      path,
      "signal-place",
      `${kind} reads the visited mote's cell, so it is used only in a rule.`,
    );
  }
}

/**
 * Refuses a list of every patch of a tier that can have more cells than a tick may visit.
 * @param kind - The kind listed, or `undefined` once an error was reported.
 * @param path - The path of the block that lists it.
 * @param c - The context.
 */
function denseList(kind: Kind | undefined, path: DocumentPath, c: Context): void {
  if (kind?.patch !== true) {
    return;
  }
  const tier = c.model.kindTiers.get(kind.id);
  if (tier !== undefined && c.model.tiers[tier]?.dense === true) {
    c.report(
      path,
      "dense-visit",
      `The tier of ${kind.id} can have more cells than a tick may visit, so its patches are never listed all at once.`,
    );
  }
}

/** The number of octaves of fractal noise is at least 1, and a constant one is a whole number. */
const FIRST_OCTAVE = 1;
/** The axes of the square torus whose points a distance helper reads. */
const TORUS_AXES = 2;

export function asNumber(node: Expression, path: DocumentPath, c: Context, what: string): void {
  expect(expression(node, path, c), "number", c, { path, what });
}

/**
 * Checks a position: a point of the space, or a list of numbers, which both languages hold as the same array of coordinates and whose length the engine checks when it reads it.
 * @param node - The expression.
 * @param path - Its path.
 * @param c - The context.
 * @param what - What a refusal calls it.
 */
export function asPosition(node: Expression, path: DocumentPath, c: Context, what: string): void {
  const type = expression(node, path, c);
  if (type?.t !== "numbers") {
    expect(type, "position", c, { path, what });
  }
}

export function asNumbers(node: Expression, path: DocumentPath, c: Context, what: string): void {
  expect(expression(node, path, c), "numbers", c, { path, what });
}

export function asCondition(node: Expression, path: DocumentPath, c: Context, what: string): void {
  expect(expression(node, path, c), "condition", c, { path, what });
}

export function asMote(
  node: Expression,
  path: DocumentPath,
  c: Context,
  what: string,
): MoteTy | undefined {
  const type = expression(node, path, c);

  return expect(type, "mote", c, { path, what }) && type?.t === "mote" ? type : undefined;
}

export function asList(
  node: Expression,
  path: DocumentPath,
  c: Context,
  what: string,
): ListTy | undefined {
  const type = expression(node, path, c);

  return expect(type, "list", c, { path, what }) && type?.t === "list" ? type : undefined;
}

/** A mote of a patches kind, which a position or a neighbourhood is read from. */
export function asPatchMote(
  node: Expression,
  path: DocumentPath,
  c: Context,
  what: string,
): MoteTy | undefined {
  const mote = asMote(node, path, c, what);
  if (mote !== undefined && c.model.kinds.get(mote.kind)?.patch === false) {
    c.report(
      path,
      "wrong-kind-class",
      `${what} must be a patch, and ${mote.kind} is an agents kind.`,
    );

    return undefined;
  }

  return mote;
}

/** A mote of an agents kind (free), which can die, move and be spawned. */
export function asAgentMote(
  node: Expression,
  path: DocumentPath,
  c: Context,
  what: string,
): MoteTy | undefined {
  const mote = asMote(node, path, c, what);
  if (mote !== undefined && c.model.kinds.get(mote.kind)?.patch === true) {
    c.report(
      path,
      "wrong-kind-class",
      `${what} must be an agent, and ${mote.kind} is a patches kind.`,
    );

    return undefined;
  }

  return mote;
}

/** The type of a list: of numbers, or of the motes of a kind. */
export type ListOrNumbers = Extract<Ty, { readonly t: "list" | "numbers" }>;

/**
 * A list of numbers or a list of motes.
 * @param node - The expression.
 * @param path - Its path.
 * @param c - The context.
 * @returns Its type, or `undefined` when it is neither or an error was already reported.
 */
function anyList(node: Expression, path: DocumentPath, c: Context): ListOrNumbers | undefined {
  const type = expression(node, path, c);
  if (type === undefined) {
    return undefined;
  }
  if (type.t !== "list" && type.t !== "numbers") {
    c.report(
      path,
      "type-mismatch",
      `The list must be a list of numbers or of motes, not a ${describe(type)}.`,
    );

    return undefined;
  }

  return type;
}

/**
 * Checks a value put in a list or looked for in one: a number for a list of numbers, a mote of the list's kind for a list of motes.
 * @param node - The value.
 * @param list - The list's type, or `undefined` once an error was reported, when the value is checked for its own mistakes only.
 * @param c - The context.
 * @param at - The value's path and what a refusal calls it.
 */
export function asElement(
  node: Expression,
  list: ListOrNumbers | undefined,
  c: Context,
  at: Site,
): void {
  const { path, what } = at;
  if (list === undefined) {
    expression(node, path, c);
  } else if (list.t === "numbers") {
    asNumber(node, path, c, what);
  } else {
    const mote = asMote(node, path, c, what);
    if (mote !== undefined && mote.kind !== list.kind) {
      c.report(
        path,
        "kind-mismatch",
        `The list holds motes of ${list.kind}, and ${what.charAt(0).toLowerCase()}${what.slice(1)} is of ${mote.kind}.`,
      );
    }
  }
}

/** A list given with the kind and field a block reads: the kind is the list's own, and the field is one of its fields. */
function listWithField(
  node: { readonly field: string; readonly kind: string; readonly list: Expression },
  path: DocumentPath,
  c: Context,
): ListTy | undefined {
  const list = asList(node.list, [...path, "list"], c, "The list");
  const kind = kindNamed(node.kind, [...path, "kind"], c);
  if (list !== undefined && kind !== undefined) {
    if (list.kind !== kind.id) {
      c.report(
        [...path, "kind"],
        "kind-mismatch",
        `The list holds motes of ${list.kind}, not ${kind.id}.`,
      );
    }
    fieldNamed(kind, node.field, [...path, "field"], c);
  }

  return list;
}

/**
 * Checks a read of where a mote is: a patch is where its slot says, and only an agent's position is read from the world.
 * @param mote - The mote, or `undefined` once an error was reported.
 * @param path - The path of the block that reads it.
 * @param c - The context.
 */
function positionOf(mote: MoteTy | undefined, path: DocumentPath, c: Context): void {
  if (mote !== undefined && c.model.kinds.get(mote.kind)?.patch === false) {
    checkUses([{ does: "position" }], path, c);
  }
}

type ExpressionHandler<K extends Exclude<ExpressionKind, "number">> = (
  node: ExpressionNode<K>,
  path: DocumentPath,
  c: Context,
) => Ty | undefined;

/** How each kind of expression is checked and what it gives (`undefined` when an error was already reported, so one mistake is one finding). The mapped type makes this table exactly the kinds the schema defines. */
const expressionHandlers: {
  readonly [K in Exclude<ExpressionKind, "number">]: ExpressionHandler<K>;
} = {
  all: (node, path, c) => {
    const kind = kindNamed(node.kind, [...path, "kind"], c);
    denseList(kind, path, c);
    if (kind?.patch === false) {
      checkUses([{ does: "list" }], path, c);
    }

    return kind === undefined ? undefined : { kind: kind.id, t: "list" };
  },
  and: (node, path, c) => {
    asCondition(node.a, [...path, "a"], c, "Each side of and");
    asCondition(node.b, [...path, "b"], c, "Each side of and");

    return CONDITION;
  },
  arith: (node, path, c) => {
    asNumber(node.a, [...path, "a"], c, "An operand");
    asNumber(node.b, [...path, "b"], c, "An operand");

    return NUMBER;
  },
  ascending: (node, path, c) => {
    asNumbers(node.list, [...path, "list"], c, "The list");

    return NUMBERS;
  },
  at: (node, path, c) => {
    positionOf(asMote(node.mote, [...path, "mote"], c, "The mote"), path, c);

    return POSITION;
  },
  below: (node, path, c) => {
    asNumber(node.n, [...path, "n"], c, "The bound");

    return NUMBER;
  },
  best: (node, path, c) => listWithField(node, path, c),
  byCell: (node, path, c) => {
    const kind = kindNamed(node.kind, [...path, "kind"], c);
    denseList(kind, path, c);
    if (kind?.patch === false) {
      checkUses([{ does: "occupants" }], path, c);
    }

    return kind === undefined ? undefined : { kind: kind.id, t: "list" };
  },
  call: (node, path, c) => checkCall(node, path, c, "reporter"),
  cell: (node, path, c) => {
    positionOf(asAgentMote(node.mote, [...path, "mote"], c, "The mote"), path, c);
    const patch = patchKind(path, c);

    return patch === undefined ? undefined : { kind: patch.id, t: "mote" };
  },
  cellIndex: (node, path, c) => {
    positionOf(asMote(node.mote, [...path, "mote"], c, "The mote"), path, c);

    return NUMBER;
  },
  cellOf: (node, path, c) => {
    asPosition(node.point, [...path, "point"], c, "The point");

    return NUMBER;
  },
  cellsWithin: (node, path, c) => {
    asNumber(node.cell, [...path, "cell"], c, "The cell");
    asNumber(node.radius, [...path, "radius"], c, "The radius");
    if (typeof node.radius === "number" && !(Number.isInteger(node.radius) && node.radius >= 0)) {
      c.report(
        [...path, "radius"],
        "repeat-count",
        `The radius ${String(node.radius)} is not a non-negative whole number of steps.`,
      );
    }

    return NUMBERS;
  },
  centreOf: (node, path, c) => {
    asNumber(node.cell, [...path, "cell"], c, "The cell");

    return POSITION;
  },
  chance: (node, path, c) => {
    asNumber(node.p, [...path, "p"], c, "The probability");

    return CONDITION;
  },
  choice: (node, path, c) => {
    const parameter = c.model.params.get(node.param);
    if (parameter === undefined) {
      c.report(
        [...path, "param"],
        "unknown-parameter",
        `The parameter ${node.param} is not declared.`,
      );
    } else if (
      parameter.t !== "choice" ||
      !parameter.choices.some((one) => typeof one === "string")
    ) {
      c.report(
        [...path, "param"],
        "choice-literal",
        `${node.param} is not a choice parameter with text choices.`,
      );
    } else if (!parameter.choices.includes(node.is)) {
      c.report(
        [...path, "is"],
        "choice-literal",
        `${JSON.stringify(node.is)} is not one of the choices of ${node.param}.`,
      );
    }

    return CONDITION;
  },
  cmp: (node, path, c) => {
    asNumber(node.a, [...path, "a"], c, "An operand");
    asNumber(node.b, [...path, "b"], c, "An operand");

    return CONDITION;
  },
  cond: (node, path, c) => {
    asCondition(node.when, [...path, "when"], c, "The condition");
    const then = expression(node.then, [...path, "then"], c);
    const otherwise = expression(node.otherwise, [...path, "otherwise"], c);
    if (then === undefined || otherwise === undefined) {
      return undefined;
    }
    if (then.t === "condition" || then.t === "list" || then.t === "numbers") {
      c.report(
        [...path, "then"],
        "type-mismatch",
        `A conditional gives a number, a mote or a position, not a ${describe(then)}.`,
      );

      return undefined;
    }
    if (!same(then, otherwise)) {
      c.report(
        [...path, "otherwise"],
        "type-mismatch",
        `Both branches of a conditional have one type, and ${describe(then)} and ${describe(otherwise)} differ.`,
      );

      return undefined;
    }

    return then;
  },
  const: (node, path, c) => {
    if (!c.model.constants.has(node.name)) {
      c.report(path, "unknown-constant", missingConstant(node.name, c));
    }

    return NUMBER;
  },
  contains: (node, path, c) => {
    const list = anyList(node.list, [...path, "list"], c);
    asElement(node.value, list, c, { path: [...path, "value"], what: "The value looked for" });

    return CONDITION;
  },
  coordinate: (node, path, c) => {
    asPosition(node.at, [...path, "at"], c, "The position");
    asNumber(node.axis, [...path, "axis"], c, "The axis");
    if (
      typeof node.axis === "number" &&
      !(Number.isInteger(node.axis) && node.axis >= 0 && node.axis < tierOf(c).axes.most)
    ) {
      c.report(
        [...path, "axis"],
        "axis-range",
        `The axis ${String(node.axis)} is not a whole number from 0 below the ${axesText(tierOf(c).axes)} axes of the space.`,
      );
    }

    return NUMBER;
  },
  count: (node, path, c) => {
    kindNamed(node.kind, [...path, "kind"], c);
    checkUses([{ does: "count" }], path, c);

    return NUMBER;
  },
  countWhere: (node, path, c) => {
    asNumber(node.value, [...path, "value"], c, "The value compared");
    listWithField(node, path, c);

    return NUMBER;
  },
  false: () => CONDITION,
  firstOccupant: (node, path, c) => occupantsOf(node, path, c, "mote"),
  groupSizes: (node, path, c) => {
    freeMoteList(node.list, [...path, "list"], c);
    asNumber(node.size, [...path, "size"], c, "The side of the torus");
    asNumber(node.link, [...path, "link"], c, "The link distance");

    return NUMBERS;
  },
  meanNearestNeighbour: (node, path, c) => {
    freeMoteList(node.list, [...path, "list"], c);
    asNumber(node.size, [...path, "size"], c, "The side of the torus");

    return NUMBER;
  },
  neighboursOf: (node, path, c) => {
    asNumber(node.cell, [...path, "cell"], c, "The cell");

    return NUMBERS;
  },
  occupantsAt: (node, path, c) => {
    asNumber(node.cell, [...path, "cell"], c, "The cell");
    const kind = kindNamed(node.kind, [...path, "kind"], c);
    if (kind?.patch === true) {
      c.report(
        [...path, "kind"],
        "wrong-kind-class",
        `${kind.id} is a patches kind, and only agents occupy a cell by index.`,
      );
    }
    checkUses([{ does: "occupants" }], path, c);

    return kind === undefined ? undefined : { kind: kind.id, t: "list" };
  },
  fractalNoise: (node, path, c) => {
    asNumber(node.seed, [...path, "seed"], c, "The seed");
    asNumbers(node.point, [...path, "point"], c, "The point");
    asNumber(node.octaves, [...path, "octaves"], c, "The number of octaves");
    if (
      typeof node.octaves === "number" &&
      !(Number.isInteger(node.octaves) && node.octaves >= FIRST_OCTAVE)
    ) {
      c.report(
        [...path, "octaves"],
        "noise-octaves",
        `${String(node.octaves)} octaves is not a whole number of at least 1.`,
      );
    }

    return NUMBER;
  },
  infinity: () => NUMBER,
  item: (node, path, c) => {
    const list = anyList(node.list, [...path, "list"], c);
    asNumber(node.index, [...path, "index"], c, "The index");

    return list === undefined || list.t === "numbers" ? NUMBER : { kind: list.kind, t: "mote" };
  },
  length: (node, path, c) => {
    const type = expression(node.list, [...path, "list"], c);
    if (type !== undefined && type.t !== "list" && type.t !== "numbers") {
      c.report(
        [...path, "list"],
        "type-mismatch",
        `The length is of a list of numbers or of motes, not a ${describe(type)}.`,
      );
    }

    return NUMBER;
  },
  local: (node, path, c) => {
    const binding = c.scope.lookup(node.name);
    if (binding === undefined) {
      c.report(
        path,
        "unknown-local",
        `The local ${node.name} is not declared in this block or one around it.`,
      );
    }

    return binding?.type;
  },
  math: (node, path, c) => {
    asNumber(node.x, [...path, "x"], c, "The argument");
    const binary = BINARY_MATH.includes(node.fn);
    if (binary && node.y === undefined) {
      c.report(path, "math-arity", `${node.fn} takes two arguments.`);
    } else if (!binary && node.y !== undefined) {
      c.report([...path, "y"], "math-arity", `${node.fn} takes one argument.`);
    }
    if (node.y !== undefined) {
      asNumber(node.y, [...path, "y"], c, "The argument");
    }

    return NUMBER;
  },
  me: (_node, path, c) => {
    if (c.visited === undefined) {
      c.report(path, "no-visited-mote", "The visited mote exists only inside a rule.");

      return undefined;
    }

    return { kind: c.visited.id, t: "mote" };
  },
  minus: (node, path, c) => {
    const list = anyList(node.list, [...path, "list"], c);
    const removed = anyList(node.removed, [...path, "removed"], c);
    if (list !== undefined && removed !== undefined && !same(list, removed)) {
      c.report(
        [...path, "removed"],
        "type-mismatch",
        `The elements left out are a ${describe(removed)}, and the list is a ${describe(list)}.`,
      );
    }

    return list;
  },
  near: (node, path, c) => {
    asMote(node.of, [...path, "of"], c, "The mote");
    const kind = kindNamed(node.kind, [...path, "kind"], c);
    if (kind?.patch === true) {
      c.report(
        [...path, "kind"],
        "wrong-kind-class",
        `${kind.id} is a patches kind, and near finds free motes.`,
      );
    }
    asNumber(node.radius, [...path, "radius"], c, "The radius");
    if (typeof node.radius === "number" && !(Number.isFinite(node.radius) && node.radius >= 0)) {
      c.report(
        [...path, "radius"],
        "repeat-count",
        `The radius ${String(node.radius)} is not a finite distance of at least 0.`,
      );
    }
    checkUses([{ block: "near", does: "space" }, { does: "near" }], path, c);

    return kind === undefined ? undefined : { kind: kind.id, t: "list" };
  },
  motes: (node, path, c) => {
    const kind = kindNamed(node.kind, [...path, "kind"], c);

    return kind === undefined ? undefined : { kind: kind.id, t: "list" };
  },
  neighbours: (node, path, c) => {
    const mote = asPatchMote(node.of, [...path, "of"], c, "The patch");

    return mote === undefined ? undefined : { kind: mote.kind, t: "list" };
  },
  not: (node, path, c) => {
    asCondition(node.a, [...path, "a"], c, "The operand of not");

    return CONDITION;
  },
  numbers: (node, path, c) => {
    node.items.forEach((item, index) => {
      asNumber(item, [...path, "items", index], c, "An element");
    });

    return NUMBERS;
  },
  occupantCount: (node, path, c) => occupantsOf(node, path, c, "number"),
  occupants: (node, path, c) => occupantsOf(node, path, c, "list"),
  of: (node, path, c) => {
    const mote = asMote(node.mote, [...path, "mote"], c, "The mote");
    const kind = mote === undefined ? undefined : c.model.kinds.get(mote.kind);
    if (kind !== undefined) {
      fieldNamed(kind, node.field, [...path, "field"], c);
    }

    return NUMBER;
  },
  or: (node, path, c) => {
    asCondition(node.a, [...path, "a"], c, "Each side of or");
    asCondition(node.b, [...path, "b"], c, "Each side of or");

    return CONDITION;
  },
  param: (node, path, c) => {
    const parameter = c.model.params.get(node.name);
    if (parameter === undefined) {
      c.report(path, "unknown-parameter", `The parameter ${node.name} is not declared.`);
    } else if (parameter.t === "choice" && parameter.choices.some((c2) => typeof c2 === "string")) {
      c.report(path, "type-mismatch", `${node.name} is a text choice and has no number to read.`);
    }

    return NUMBER;
  },
  pick: (node, path, c) => {
    const type = expression(node.list, [...path, "list"], c);
    if (type?.t === "numbers") {
      return NUMBER;
    }
    const isList = expect(type, "list", c, { path: [...path, "list"], what: "The list" });

    return isList && type?.t === "list" ? { kind: type.kind, t: "mote" } : undefined;
  },
  pos: (node, path, c) => {
    node.coords.forEach((coordinate, index) => {
      asNumber(coordinate, [...path, "coords", index], c, "A coordinate");
    });
    if (!holdsAxes(tierOf(c).axes, node.coords.length)) {
      c.report(
        [...path, "coords"],
        "position-arity",
        `A position has ${axesText(tierOf(c).axes)} coordinates, one per axis of the space, not ${String(node.coords.length)}.`,
      );
    }

    return POSITION;
  },
  lightDelay: (node, path, c) => {
    asNumber(node.from, [...path, "from"], c, "The cell it leaves");
    asNumber(node.to, [...path, "to"], c, "The cell it reaches");
    checkUses([{ block: "lightDelay", does: "space" }], path, c);

    return NUMBER;
  },
  linkDelays: (node, path, c) => {
    asNumber(node.channel, [...path, "channel"], c, "The channel");

    return NUMBERS;
  },
  linkTargets: (node, path, c) => {
    asNumber(node.channel, [...path, "channel"], c, "The channel");

    return NUMBERS;
  },
  orbitPosition: (node, path, c) => {
    asNumber(node.cell, [...path, "cell"], c, "The body");
    checkUses([{ block: "orbitPosition", does: "space" }], path, c);

    return POSITION;
  },
  random: () => NUMBER,
  received: (node, path, c) => {
    asNumber(node.channel, [...path, "channel"], c, "The channel");

    return NUMBERS;
  },
  moteAt: (node, path, c) => {
    const kind = kindNamed(node.kind, [...path, "kind"], c);
    asNumber(node.slot, [...path, "slot"], c, "The slot");
    const slot = node.slot;
    if (
      kind?.patch === true &&
      typeof slot === "object" &&
      slot.k === "cellIndex" &&
      kind.id === c.model.tiers[c.model.kindTiers.get(kind.id) ?? c.tier]?.patch?.id
    ) {
      c.report(
        path,
        "kind-mismatch",
        "The patch at a mote's cell index is the cell block, which the programs write the same way.",
      );
    }

    return kind === undefined ? undefined : { kind: kind.id, t: "mote" };
  },
  slot: (node, path, c) => {
    asMote(node.mote, [...path, "mote"], c, "The mote");

    return NUMBER;
  },
  woken: (node, path, c) => {
    kindNamed(node.kind, [...path, "kind"], c);
    if (!c.metric) {
      c.report(path, "woken-place", "The woken cells of a tier are read only in a metric.");
    }

    return NUMBERS;
  },
  rem: (node, path, c) => {
    asNumber(node.a, [...path, "a"], c, "An operand");
    asNumber(node.b, [...path, "b"], c, "An operand");

    return NUMBER;
  },
  seed: () => NUMBER,
  sum: (node, path, c) => {
    listWithField(node, path, c);

    return NUMBER;
  },
  take: (node, path, c) => {
    const list = anyList(node.list, [...path, "list"], c);
    asNumber(node.count, [...path, "count"], c, "The count");

    return list;
  },
  tick: () => NUMBER,
  total: (node, path, c) => {
    const kind = kindNamed(node.kind, [...path, "kind"], c);
    if (kind !== undefined) {
      fieldNamed(kind, node.field, [...path, "field"], c);
    }
    checkUses([{ does: "total" }], path, c);

    return NUMBER;
  },
  true: () => CONDITION,
  valueNoise: (node, path, c) => {
    asNumber(node.seed, [...path, "seed"], c, "The seed");
    asNumbers(node.point, [...path, "point"], c, "The point");

    return NUMBER;
  },
  within: (node, path, c) => {
    const mote = asPatchMote(node.of, [...path, "of"], c, "The patch");
    asNumber(node.radius, [...path, "radius"], c, "The radius");

    return mote === undefined ? undefined : { kind: mote.kind, t: "list" };
  },
};

/** Where a call is checked: the call's name and arguments, which are the same members in the expression `call` and the statement `invoke`. */
export interface CallNode {
  readonly args: readonly Expression[];
  readonly name: string;
}

/**
 * Checks a call of a reporter or a procedure: that it exists, is the kind the block calls, gets the arguments its parameters take and may run where it is called.
 * @param node - The call.
 * @param path - Its path.
 * @param c - The context.
 * @param wanted - The kind of routine the block calls.
 * @returns What a reporter gives; `undefined` for a procedure or an error already reported.
 */
export function checkCall(
  node: CallNode,
  path: DocumentPath,
  c: Context,
  wanted: "procedure" | "reporter",
): Ty | undefined {
  const types = node.args.map((arg, index) => expression(arg, [...path, "args", index], c));
  const info = c.model.routines.get(node.name);
  if (info === undefined) {
    c.report([...path, "name"], "unknown-routine", `The ${wanted} ${node.name} is not declared.`);

    return undefined;
  }
  const { routine } = info;
  if (routine.t !== wanted) {
    c.report(
      [...path, "name"],
      "type-mismatch",
      wanted === "reporter"
        ? `${node.name} is a procedure and gives no value.`
        : `${node.name} is a reporter, and a statement runs a procedure.`,
    );

    return undefined;
  }
  if (types.length !== routine.params.length) {
    c.report(
      [...path, "args"],
      "call-arity",
      `${node.name} takes ${String(routine.params.length)} arguments, not ${String(types.length)}.`,
    );
  } else {
    routine.params.forEach((param, index) => {
      checkArgument(param, types[index], [...path, "args", index], c);
    });
  }
  if (c.metric && (info.writes || info.draws)) {
    c.report(
      path,
      "metric-reporter",
      `A metric may not call ${node.name}, which ${info.writes ? "writes" : "draws"}.`,
    );
  }
  if (c.generator && !info.pure) {
    c.report(
      path,
      "generator-purity",
      `A generated field may not call ${node.name}, which reads the world, draws or writes.`,
    );
  }
  checkUses(callUses(c.model.usesOf(node.name), routine, node.args), path, c, node.name);

  return routine.t === "reporter" ? declaredTy(routine.gives) : undefined;
}

function checkArgument(
  param: RoutineParameter,
  type: Ty | undefined,
  path: DocumentPath,
  c: Context,
): void {
  if (type === undefined) {
    return;
  }
  const wanted = declaredTy(param);
  if (type.t !== wanted.t) {
    c.report(
      path,
      "type-mismatch",
      `${param.name} is a ${describe(wanted)}, not a ${describe(type)}.`,
    );
  } else if (!same(type, wanted)) {
    c.report(
      path,
      "kind-mismatch",
      `${param.name} is a ${describe(wanted)}, and the argument is a ${describe(type)}.`,
    );
  }
}

/**
 * Checks a list of the motes of a free kind whose positions are points of a torus of two axes.
 * @param node - The list.
 * @param path - Its path.
 * @param c - The context.
 */
function freeMoteList(node: Expression, path: DocumentPath, c: Context): void {
  const type = expression(node, path, c);
  if (!expect(type, "list", c, { path, what: "The motes" }) || type?.t !== "list") {
    return;
  }
  if (c.model.kinds.get(type.kind)?.patch === true) {
    c.report(
      path,
      "wrong-kind-class",
      `${type.kind} is a patches kind, which has no points on a torus.`,
    );
  } else {
    checkUses([{ does: "position" }], path, c);
  }
  if (!holdsAxes(tierOf(c).axes, TORUS_AXES)) {
    c.report(
      path,
      "position-arity",
      `A point of a torus has ${String(TORUS_AXES)} coordinates, and the space has ${axesText(tierOf(c).axes)} axes.`,
    );
  }
}

/** The agents of a kind on a patch: the list of them, how many, or the first. */
function occupantsOf(
  node: { readonly at: Expression; readonly kind: string },
  path: DocumentPath,
  c: Context,
  gives: "list" | "mote" | "number",
): Ty | undefined {
  asPatchMote(node.at, [...path, "at"], c, "The patch");
  const kind = kindNamed(node.kind, [...path, "kind"], c);
  if (kind?.patch === true) {
    c.report(
      [...path, "kind"],
      "wrong-kind-class",
      `${kind.id} is a patches kind, and only agents occupy a patch.`,
    );
  }
  checkUses([{ does: "occupants" }], path, c);
  if (gives === "number") {
    return NUMBER;
  }

  return kind === undefined ? undefined : { kind: kind.id, t: gives };
}

function isExpressionKind(key: string): key is Exclude<ExpressionKind, "number"> {
  return Object.hasOwn(expressionHandlers, key);
}

/** The kinds of expression the validator has a rule for: the keys of its table, which the schema's kinds must equal. */
export const VALIDATED_EXPRESSION_KINDS: readonly ExpressionKind[] = [
  "number",
  ...Object.keys(expressionHandlers).filter(isExpressionKind),
];

function evaluate<K extends Exclude<ExpressionKind, "number">>(
  kind: K,
  node: ExpressionNode<K>,
  path: DocumentPath,
  c: Context,
): Ty | undefined {
  if (DRAWING.has(kind)) {
    if (c.metric) {
      c.report(path, "metric-reporter", `A metric may not draw, and ${kind} does.`);
    }
    checkUses([{ does: "draw" }], path, c);
  }
  if (RULE_ONLY.has(kind)) {
    inRule(kind, path, c);
  }
  if (c.generator && !PURE_EXPRESSIONS.has(kind)) {
    c.report(
      path,
      "generator-purity",
      `A generated field computes from its cell, the parameters and the seed alone, and ${kind} reads the world or draws.`,
    );
  }

  return expressionHandlers[kind](node, path, c);
}

export function expression(node: Expression, path: DocumentPath, c: Context): Ty | undefined {
  return typeof node === "number" ? NUMBER : evaluate(node.k, node, path, c);
}
