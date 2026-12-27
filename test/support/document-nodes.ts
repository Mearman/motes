import type {
  DocumentPath,
  Expression,
  ExpressionKind,
  MotesDocument,
  Statement,
  Trivia,
} from "../../src/document/index.ts";
import {
  isContinuous,
  isHex,
  isRingSystem,
  isSmallWorld,
  isSphere,
  isTopopolis,
  tiersOf,
} from "../../src/document/index.ts";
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
  const: [],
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
  lightDelay: ["from", "to"],
  linkDelays: ["channel"],
  linkTargets: ["channel"],
  local: [],
  math: ["x", "y"],
  me: [],
  minus: ["list", "removed"],
  moteAt: ["slot"],
  motes: [],
  neighbours: ["of"],
  not: ["a"],
  numbers: ["items"],
  occupantCount: ["at"],
  occupants: ["at"],
  of: ["mote"],
  or: ["a", "b"],
  orbitPosition: ["cell"],
  param: [],
  pick: ["list"],
  pos: ["coords"],
  random: [],
  received: ["channel"],
  rem: ["a", "b"],
  seed: [],
  slot: ["mote"],
  sum: ["list"],
  take: ["list", "count"],
  tick: [],
  total: [],
  true: [],
  valueNoise: ["seed", "point"],
  near: ["of", "radius"],
  within: ["of", "radius"],
  woken: [],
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
  clearDrawing: { bodies: [], expressions: ["mote"] },
  comment: { bodies: [], expressions: [] },
  continue: { bodies: [], expressions: [] },
  die: { bodies: [], expressions: ["mote"] },
  each: { bodies: ["body"], expressions: ["list"] },
  emit: { bodies: [], expressions: ["channel", "kind", "source", "target", "arrives", "value"] },
  focus: { bodies: [], expressions: ["id", "at", "radius"] },
  if: { bodies: ["otherwise"], expressions: [] },
  invoke: { bodies: [], expressions: ["args"] },
  let: { bodies: [], expressions: ["value"] },
  move: { bodies: [], expressions: ["to"] },
  penColour: { bodies: [], expressions: ["mote", "colour"] },
  penDown: { bodies: [], expressions: ["mote"] },
  penUp: { bodies: [], expressions: ["mote"] },
  penWidth: { bodies: [], expressions: ["mote", "width"] },
  repeat: { bodies: ["body"], expressions: ["count"] },
  repeatUntil: { bodies: ["body"], expressions: ["until"] },
  set: { bodies: [], expressions: ["mote", "value"] },
  setItem: { bodies: [], expressions: ["index", "value"] },
  spawn: { bodies: [], expressions: ["at"] },
  stop: { bodies: [], expressions: [] },
  transfer: { bodies: [], expressions: ["from", "to", "amount"] },
  watermark: { bodies: [], expressions: ["cell", "tick"] },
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

function listed(key: string | DocumentPath, values: readonly Triviate[]): DocumentPath[] {
  const path = typeof key === "string" ? [key] : key;

  return values.flatMap((value, index) => [
    [...path, index],
    ...triviaPaths([...path, index], value),
  ]);
}

/**
 * The paths of the expressions of a space: the edge a parameter chooses, the sizes of a lattice, the nodes, reach and rewiring of a network, the frequency of a sphere, the columns and rows of a hexagonal lattice, or the dimensions, extent and bin of a continuous space.
 * @param space - The space declaration.
 * @returns The paths.
 */
function spaceExpressions(space: MotesDocument["space"], path: DocumentPath): DocumentPath[] {
  if (isSmallWorld(space)) {
    return (["nodes", "reach", "rewiring"] as const).flatMap((key) =>
      expressionPaths(space[key], [...path, key]),
    );
  }

  if (isSphere(space)) {
    return expressionPaths(space.frequency, [...path, "frequency"]);
  }
  if (isHex(space)) {
    return [
      ...(["columns", "rows"] as const).flatMap((key) =>
        expressionPaths(space[key], [...path, key]),
      ),
      ...(typeof space.edge === "string" ? [] : expressionPaths(space.edge, [...path, "edge"])),
    ];
  }
  if (isContinuous(space)) {
    return [
      ...(["dimensions", "extent", "bin"] as const).flatMap((key) =>
        expressionPaths(space[key], [...path, key]),
      ),
      ...(typeof space.edge === "string" ? [] : expressionPaths(space.edge, [...path, "edge"])),
    ];
  }
  if (isTopopolis(space)) {
    return (["segments", "axial", "circ", "shells"] as const).flatMap((key) =>
      expressionPaths(space[key], [...path, key]),
    );
  }
  if (isRingSystem(space)) {
    return [];
  }

  return [
    ...(typeof space.edge === "string" ? [] : expressionPaths(space.edge, [...path, "edge"])),
    ...space.sizes.flatMap((size, index) => expressionPaths(size, [...path, "sizes", index])),
  ];
}

/**
 * Every path of a document that a program prints a form for: the declarations, the statements, the expressions and the comments that are trivia.
 * @param document - A document.
 * @returns The paths, each once.
 */
export function printedPaths(document: MotesDocument): DocumentPath[] {
  const tiers = tiersOf(document);

  return [
    ["name"],
    ...(document.title === undefined ? [] : [["title"]]),
    ...listed("params", document.params),
    ...(document.constants ?? []).flatMap((constant, index) => [
      ["constants", index],
      ...triviaPaths(["constants", index], constant),
      ...expressionPaths(constant.e, ["constants", index, "e"]),
    ]),
    ...(document.tier === undefined ? [] : [["tier"]]),
    ...(document.tiers ?? []).flatMap((tier, index) => [
      ["tiers", index],
      ...triviaPaths(["tiers", index], tier),
    ]),
    ...tiers.flatMap((tier) => [
      [...tier.path, "space"],
      ...spaceExpressions(tier.space, [...tier.path, "space"]),
      ...triviaPaths([...tier.path, "space"], tier.space),
      ...listed([...tier.path, "kinds"], tier.kinds),
      ...tier.kinds.flatMap((kind, index) =>
        kind.fields.flatMap((field, at) => {
          const path = [...tier.path, "kinds", index, "fields", at];

          return [
            path,
            ...triviaPaths(path, field),
            ...(field.t === "generated" ? expressionPaths(field.e, [...path, "e"]) : []),
          ];
        }),
      ),
      ...(tier.setup === undefined
        ? []
        : [
            [...tier.path, "setup"],
            ...triviaPaths([...tier.path, "setup"], tier.setup),
            ...statementPaths(tier.setup.body, [...tier.path, "setup", "body"]),
          ]),
      ...tier.rules.flatMap((rule, index) => {
        const path = [...tier.path, "rules", index];

        return [
          path,
          [...path, "name"],
          ...triviaPaths(path, rule),
          ...statementPaths(rule.body, [...path, "body"]),
        ];
      }),
    ]),
    ...document.routines.flatMap((routine, index) => [
      ["routines", index],
      ...triviaPaths(["routines", index], routine),
      ...statementPaths(routine.body, ["routines", index, "body"]),
      ...(routine.t === "reporter" ? expressionPaths(routine.e, ["routines", index, "e"]) : []),
    ]),
    ...(document.couplings ?? []).flatMap((coupling, index) => [
      ["couplings", index],
      ...triviaPaths(["couplings", index], coupling),
      ...statementPaths(coupling.down, ["couplings", index, "down"]),
      ...statementPaths(coupling.up, ["couplings", index, "up"]),
    ]),
    ...(document.projection === undefined
      ? []
      : [["projection"], ...triviaPaths(["projection"], document.projection)]),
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
