import type {
  DocumentPath,
  Expression,
  ExpressionKind,
  MotesDocument,
  Statement,
  Trivia,
} from "../../src/document/index.ts";
import { isSmallWorld, isSphere } from "../../src/document/index.ts";
import { isRecord } from "./records.ts";

/** The members of each kind of expression that hold expressions, by the kind. Written apart from the printers, so a test of their source maps does not use their own traversal. */
const EXPRESSION_MEMBERS: Readonly<Record<Exclude<ExpressionKind, "number">, readonly string[]>> = {
  all: [],
  and: ["a", "b"],
  arith: ["a", "b"],
  ascending: ["list"],
  at: ["mote"],
  below: ["n"],
  best: ["list"],
  byCell: [],
  call: ["args"],
  cell: ["mote"],
  cellIndex: ["mote"],
  cellOf: ["point"],
  cellsWithin: ["cell", "radius"],
  centreOf: ["cell"],
  groupSizes: ["list", "size", "link"],
  meanNearestNeighbour: ["list", "size"],
  neighboursOf: ["cell"],
  occupantsAt: ["cell"],
  chance: ["p"],
  choice: [],
  cmp: ["a", "b"],
  cond: ["when", "then", "otherwise"],
  contains: ["list", "value"],
  coordinate: ["at", "axis"],
  count: [],
  countWhere: ["list", "value"],
  false: [],
  firstOccupant: ["at"],
  fractalNoise: ["seed", "point", "octaves"],
  infinity: [],
  item: ["list", "index"],
  length: ["list"],
  local: [],
  math: ["x", "y"],
  me: [],
  minus: ["list", "removed"],
  motes: [],
  neighbours: ["of"],
  not: ["a"],
  numbers: ["items"],
  occupantCount: ["at"],
  occupants: ["at"],
  of: ["mote"],
  or: ["a", "b"],
  param: [],
  pick: ["list"],
  pos: ["coords"],
  random: [],
  rem: ["a", "b"],
  seed: [],
  sum: ["list"],
  take: ["list", "count"],
  tick: [],
  total: [],
  true: [],
  valueNoise: ["seed", "point"],
  within: ["of", "radius"],
};

/** The members of each kind of statement that hold expressions, and the ones that hold bodies. */
const STATEMENT_MEMBERS: Readonly<
  Record<
    Statement["k"],
    { readonly bodies: readonly string[]; readonly expressions: readonly string[] }
  >
> = {
  append: { bodies: [], expressions: ["value"] },
  assign: { bodies: [], expressions: ["value"] },
  break: { bodies: [], expressions: [] },
  bump: { bodies: [], expressions: ["value"] },
  change: { bodies: [], expressions: ["mote", "value"] },
  comment: { bodies: [], expressions: [] },
  continue: { bodies: [], expressions: [] },
  die: { bodies: [], expressions: ["mote"] },
  each: { bodies: ["body"], expressions: ["list"] },
  if: { bodies: ["otherwise"], expressions: [] },
  invoke: { bodies: [], expressions: ["args"] },
  let: { bodies: [], expressions: ["value"] },
  move: { bodies: [], expressions: ["to"] },
  repeat: { bodies: ["body"], expressions: ["count"] },
  repeatUntil: { bodies: ["body"], expressions: ["until"] },
  set: { bodies: [], expressions: ["mote", "value"] },
  setItem: { bodies: [], expressions: ["index", "value"] },
  spawn: { bodies: [], expressions: ["at"] },
  stop: { bodies: [], expressions: [] },
  transfer: { bodies: [], expressions: ["from", "to", "amount"] },
};

function isExpression(value: unknown): value is Expression {
  return typeof value === "number" || (isRecord(value) && typeof value.k === "string");
}

/** A thing that may carry trivia. */
interface Triviate {
  readonly trivia?: Trivia | undefined;
}

function triviaPaths(path: DocumentPath, value: Triviate): DocumentPath[] {
  return [
    ...(value.trivia?.c ?? []).map((_line, line) => [...path, "trivia", "c", line]),
    ...(value.trivia?.t === undefined ? [] : [[...path, "trivia", "t"]]),
  ];
}

function expressionPaths(node: Expression, path: DocumentPath): DocumentPath[] {
  if (typeof node === "number") {
    return [path];
  }
  const found: DocumentPath[] = [path];
  for (const key of EXPRESSION_MEMBERS[node.k]) {
    const member: unknown = Reflect.get(node, key);
    if (Array.isArray(member)) {
      member.filter(isExpression).forEach((entry, index) => {
        found.push(...expressionPaths(entry, [...path, key, index]));
      });
    } else if (isExpression(member)) {
      found.push(...expressionPaths(member, [...path, key]));
    }
  }

  return found;
}

function statementPaths(steps: readonly Statement[], path: DocumentPath): DocumentPath[] {
  return steps.flatMap((step, index) => {
    const at = [...path, index];
    const found: DocumentPath[] = [at, ...triviaPaths(at, step)];
    const members = STATEMENT_MEMBERS[step.k];
    for (const key of members.expressions) {
      const member: unknown = Reflect.get(step, key);
      if (Array.isArray(member)) {
        member.filter(isExpression).forEach((entry, number) => {
          found.push(...expressionPaths(entry, [...at, key, number]));
        });
      } else if (isExpression(member)) {
        found.push(...expressionPaths(member, [...at, key]));
      }
    }
    if (step.k === "if") {
      step.clauses.forEach((clause, number) => {
        found.push(
          ...expressionPaths(clause.when, [...at, "clauses", number, "when"]),
          ...statementPaths(clause.body, [...at, "clauses", number, "body"]),
        );
      });
    }
    if (step.k === "spawn") {
      step.fields.forEach((entry, number) => {
        found.push(...expressionPaths(entry.value, [...at, "fields", number, "value"]));
      });
    }
    for (const key of members.bodies) {
      const body: unknown = Reflect.get(step, key);
      if (Array.isArray(body)) {
        found.push(...statementPaths(body, [...at, key]));
      }
    }

    return found;
  });
}

function listed(key: string, values: readonly Triviate[]): DocumentPath[] {
  return values.flatMap((value, index) => [[key, index], ...triviaPaths([key, index], value)]);
}

/**
 * The paths of the expressions of a space: the edge a parameter chooses, the sizes of a lattice, or the nodes, reach and rewiring of a network.
 * @param space - The space declaration.
 * @returns The paths.
 */
function spaceExpressions(space: MotesDocument["space"]): DocumentPath[] {
  if (isSmallWorld(space)) {
    return (["nodes", "reach", "rewiring"] as const).flatMap((key) =>
      expressionPaths(space[key], ["space", key]),
    );
  }

  if (isSphere(space)) {
    return expressionPaths(space.frequency, ["space", "frequency"]);
  }

  return [
    ...(typeof space.edge === "string" ? [] : expressionPaths(space.edge, ["space", "edge"])),
    ...space.sizes.flatMap((size, index) => expressionPaths(size, ["space", "sizes", index])),
  ];
}

/**
 * Every path of a document that a program prints a form for: the declarations, the statements, the expressions and the comments that are trivia.
 * @param document - A document.
 * @returns The paths, each once.
 */
export function printedPaths(document: MotesDocument): DocumentPath[] {
  return [
    ["name"],
    ...(document.title === undefined ? [] : [["title"]]),
    ...listed("params", document.params),
    ["space"],
    ...spaceExpressions(document.space),
    ...triviaPaths(["space"], document.space),
    ...listed("kinds", document.kinds),
    ...document.kinds.flatMap((kind, index) =>
      kind.fields.flatMap((field, at) => [
        ["kinds", index, "fields", at],
        ...triviaPaths(["kinds", index, "fields", at], field),
        ...(field.t === "generated"
          ? expressionPaths(field.e, ["kinds", index, "fields", at, "e"])
          : []),
      ]),
    ),
    ["setup"],
    ...triviaPaths(["setup"], document.setup),
    ...statementPaths(document.setup.body, ["setup", "body"]),
    ...document.rules.flatMap((rule, index) => [
      ["rules", index],
      ["rules", index, "name"],
      ...triviaPaths(["rules", index], rule),
      ...statementPaths(rule.body, ["rules", index, "body"]),
    ]),
    ...document.routines.flatMap((routine, index) => [
      ["routines", index],
      ...triviaPaths(["routines", index], routine),
      ...statementPaths(routine.body, ["routines", index, "body"]),
      ...(routine.t === "reporter" ? expressionPaths(routine.e, ["routines", index, "e"]) : []),
    ]),
    ...document.metrics.flatMap((metric, index) => [
      ["metrics", index],
      ...triviaPaths(["metrics", index], metric),
      ...statementPaths(metric.body, ["metrics", index, "body"]),
      ...expressionPaths(metric.e, ["metrics", index, "e"]),
    ]),
    ...listed("layers", document.layers),
    ...listed("agentLayers", document.agentLayers),
  ];
}
