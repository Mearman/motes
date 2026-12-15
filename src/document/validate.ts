import { categoricalClassCount } from "../web/palettes.ts";
import { isRingSystem, isSmallWorld, isSphere, isTopopolis, tiersOf } from "./schema.ts";
import { MAX_DENSE_VISIT } from "./loop-bounds.ts";
import { RESERVED_FIELD_NAMES, RESERVED_IDENTIFIERS } from "./identifiers.ts";
import { asNumber, expression } from "./validate-expressions.ts";
import { body, declareLocal } from "./validate-statements.ts";
import { recursiveRoutines, routineInfos } from "./validate-routines.ts";
import { Scope, expect, fieldNamed, kindNamed } from "./validate-context.ts";
import type { Diagnostic, DocumentPath } from "./diagnostics.ts";
import type {
  AgentLayer,
  Coupling,
  DeclarationKind,
  Field,
  Kind,
  Layer,
  Metric,
  MotesDocument,
  Parameter,
  Routine,
  Rule,
  SmallWorldSpace,
  Space,
  TierView,
} from "./schema.ts";
import type { Context, TierModel } from "./validate-context.ts";
import type { Expression, ExpressionKind } from "./schema-nodes.ts";

/** The coordinates of a point of the unit sphere, a topopolis or a star system. */
const SPHERE_AXES = 3;
/** A geodesic sphere of frequency f has ten f squared faces' worth of vertices plus the two poles. */
const SPHERE_FACES = 10;
const SPHERE_POLES = 2;
/** The docks a topopolis ring has, which its star system places one body at each of: the engine's `DOCK_COUNT`. */
const RING_DOCKS = 9;
const U8_MAX = 255;
const I32_BITS = 31;
const I32_MIN = -(2 ** I32_BITS);
const I32_MAX = 2 ** I32_BITS - 1;
const QUANTUM_BASE = 2;

// Declarations.

function checkParameter(parameter: Parameter, path: DocumentPath, report: Context["report"]): void {
  if (parameter.t === "choice") {
    if (new Set(parameter.choices).size !== parameter.choices.length) {
      report(
        [...path, "choices"],
        "parameter-range",
        "The choices of a parameter are all different.",
      );
    }
    if (!parameter.choices.includes(parameter.def)) {
      report(
        [...path, "def"],
        "parameter-range",
        `The default ${String(parameter.def)} is not one of the choices.`,
      );
    }

    return;
  }
  if (!(parameter.min < parameter.max)) {
    report(
      path,
      "parameter-range",
      `The minimum ${String(parameter.min)} is not below the maximum ${String(parameter.max)}.`,
    );
  } else if (parameter.def < parameter.min || parameter.def > parameter.max) {
    report(
      [...path, "def"],
      "parameter-range",
      `The default ${String(parameter.def)} is outside ${String(parameter.min)} to ${String(parameter.max)}.`,
    );
  }
}

function checkField(field: Field, path: DocumentPath, report: Context["report"]): void {
  if (field.t === "generated") {
    return;
  }
  const { init } = field;
  if (field.t === "u8" && !(Number.isInteger(init) && init >= 0 && init <= U8_MAX)) {
    report(
      [...path, "init"],
      "field-init",
      `${String(init)} is not a u8 (an integer from 0 to ${String(U8_MAX)}).`,
    );
  } else if (field.t === "i32" && !(Number.isInteger(init) && init >= I32_MIN && init <= I32_MAX)) {
    report([...path, "init"], "field-init", `${String(init)} is not an i32.`);
  } else if (field.t === "conserved" && !Number.isInteger(init / QUANTUM_BASE ** field.exp)) {
    report(
      [...path, "init"],
      "field-init",
      `${String(init)} is not a multiple of the quantum 2 to the ${String(field.exp)}.`,
    );
  }
}

/** A generated field's value is a number computed from the position of its cell, so `me` is the patch and nothing else of the world is readable. */
function checkGenerated(
  field: Extract<Field, { readonly t: "generated" }>,
  kind: Kind,
  path: DocumentPath,
  c: Context,
): void {
  if (!kind.patch) {
    c.report(
      path.slice(0, -1),
      "generated-field",
      `${kind.id} is an agents kind, and only a patch has a generated field.`,
    );

    return;
  }
  const inside: Context = {
    ...c,
    generator: true,
    mode: "seq",
    scope: new Scope(undefined),
    tier: c.model.kindTiers.get(kind.id) ?? c.tier,
    visited: kind,
  };
  expect(expression(field.e, path, inside), "number", c, {
    path,
    what: "A generated field's value",
  });
}

function checkLayer(layer: Layer, path: DocumentPath, c: Context): void {
  const kind = kindNamed(layer.kind, [...path, "kind"], c);
  if (kind !== undefined) {
    fieldNamed(kind, layer.field, [...path, "field"], c);
  }
  if (layer.range === "auto") {
    return;
  }
  const [low, high] = layer.range;
  checkBound(low, [...path, "range", 0], c);
  checkBound(high, [...path, "range", 1], c);
  if (typeof low === "number" && typeof high === "number") {
    checkRange([low, high], [...path, "range"], c);
  }
}

/**
 * Checks one end of a cell layer's range: a number, a numeric parameter, or arithmetic and maths over them, which the model API evaluates when a world is built.
 * @param bound - The end.
 * @param path - Its path.
 * @param c - The context.
 */
function checkBound(bound: Expression, path: DocumentPath, c: Context): void {
  if (typeof bound === "number") {
    return;
  }
  if (bound.k === "param") {
    const parameter = c.model.params.get(bound.name);
    if (parameter === undefined) {
      c.report(path, "unknown-parameter", `The parameter ${bound.name} is not declared.`);
    } else if (parameter.t === "choice") {
      c.report(path, "layer-range", `${bound.name} is a choice parameter, not a number.`);
    }

    return;
  }
  const outsiders = sizeOutsiders(bound, path);
  for (const outsider of outsiders) {
    c.report(
      outsider.path,
      "layer-range",
      `An end of a layer's range reads numbers, parameters, arithmetic and maths only, not ${outsider.kind}.`,
    );
  }
  if (outsiders.length === 0) {
    asNumber(bound, path, c, "An end of a layer's range");
  }
}

function checkRange(
  range: readonly [number, number] | "auto",
  path: DocumentPath,
  c: Context,
): void {
  if (range !== "auto" && !(range[0] < range[1])) {
    c.report(
      path,
      "layer-range",
      `The range ${String(range[0])} to ${String(range[1])} has its low end at or above its high end.`,
    );
  }
}

function checkAgentLayer(layer: AgentLayer, path: DocumentPath, c: Context): void {
  const kind = kindNamed(layer.kind, [...path, "kind"], c);
  if (kind?.patch === true) {
    c.report(
      [...path, "kind"],
      "wrong-kind-class",
      `${kind.id} is a patches kind, and an agent layer draws agents.`,
    );
  }
  if (layer.colour.by === "class") {
    if (layer.colour.class >= categoricalClassCount()) {
      c.report(
        [...path, "colour", "class"],
        "colour-class",
        `The categorical palette has ${String(categoricalClassCount())} classes, so ${String(layer.colour.class)} is out of range.`,
      );
    }
  } else {
    if (kind !== undefined) {
      fieldNamed(kind, layer.colour.field, [...path, "colour", "field"], c);
    }
    checkRange(layer.colour.range, [...path, "colour", "range"], c);
  }
  if (layer.size !== undefined) {
    if (kind !== undefined) {
      fieldNamed(kind, layer.size.field, [...path, "size", "field"], c);
    }
    checkRange(layer.size.range, [...path, "size", "range"], c);
  }
  if (layer.heading !== undefined) {
    layer.heading.forEach((name, index) => {
      if (kind !== undefined) {
        fieldNamed(kind, name, [...path, "heading", index], c);
      }
    });
    const axes = c.model.tiers[c.model.kindTiers.get(layer.kind) ?? c.tier]?.axes;
    if (axes !== undefined && layer.heading.length !== axes) {
      c.report(
        [...path, "heading"],
        "position-arity",
        `A heading has ${String(axes)} fields, one per axis of the space, not ${String(layer.heading.length)}.`,
      );
    }
  }
}

function checkMetric(metric: Metric, path: DocumentPath, c: Context): void {
  const inside: Context = { ...c, metric: true, returns: true };
  const scope = new Scope(undefined);
  body(metric.body, [...path, "body"], inside, scope);
  const type = expression(metric.e, [...path, "e"], { ...inside, scope });
  expect(type, "number", c, { path: [...path, "e"], what: "A metric's reporter" });
}

function checkRule(rule: Rule, path: DocumentPath, c: Context): void {
  const kind = kindNamed(rule.on, [...path, "on"], c);
  if (kind === undefined) {
    return;
  }
  if (kind.patch && rule.halo === undefined && c.model.tiers[c.tier]?.dense === true) {
    c.report(
      [...path, "on"],
      "dense-visit",
      `The tier of ${kind.id} can have more than ${String(MAX_DENSE_VISIT)} cells, so a rule visits its patches with a halo around the woken cells.`,
    );
  }
  body(
    rule.body,
    [...path, "body"],
    { ...c, mode: rule.mode, visited: kind },
    new Scope(undefined),
  );
}

function checkRoutine(routine: Routine, path: DocumentPath, c: Context): void {
  const scope = new Scope(undefined);
  const inside: Context = {
    ...c,
    mode: "seq",
    returns: routine.t === "reporter",
    scope,
    visited: undefined,
  };
  routine.params.forEach((param, index) => {
    declareLocal(
      param.name,
      {
        mutable: true,
        type: param.t === "mote" ? { kind: param.kind, t: "mote" } : { t: param.t },
      },
      [...path, "params", index, "name"],
      inside,
    );
    if (param.t === "mote") {
      kindNamed(param.kind, [...path, "params", index, "kind"], c);
    }
  });
  body(routine.body, [...path, "body"], inside, scope);
  if (routine.t === "reporter") {
    const type = expression(routine.e, [...path, "e"], inside);
    expect(type, routine.gives, c, { path: [...path, "e"], what: "A reporter's result" });
    if (c.model.routines.get(routine.id)?.writes === true) {
      c.report(path, "reporter-effect", `The reporter ${routine.id} writes.`);
    }
  }
}

/** The names declared in one namespace, and the words none of them may be. */
interface Namespace {
  readonly reserved: readonly string[];
  readonly seen: Set<string>;
}

function namespace(reserved: readonly string[]): Namespace {
  return { reserved, seen: new Set() };
}

/**
 * Where a tier's own members are, which a diagnostic of its name points into.
 * @param tier - The tier.
 * @param index - Its index.
 * @returns The path of the tier: the root for the first.
 */
function tierPath(tier: TierView, index: number): DocumentPath {
  return index === 0 ? [] : tier.path;
}

/**
 * Declares a name in a namespace, reporting a name declared twice or reserved.
 * @param space - The namespace.
 * @param name - The name.
 * @param path - Where it is declared.
 * @param report - The reporter.
 */
function declareName(
  space: Namespace,
  name: string,
  path: DocumentPath,
  report: Context["report"],
): void {
  declareUnreserved(space, name, path, report);
  if (space.reserved.includes(name)) {
    report(path, "reserved-identifier", `${name} is a reserved name.`);
  }
}

/**
 * Declares a name a registered model fixes, which the printers rename in the program when it is reserved, reporting only a name declared twice.
 * @param space - The namespace.
 * @param name - The name.
 * @param path - Where it is declared.
 * @param report - The reporter.
 */
function declareUnreserved(
  space: Namespace,
  name: string,
  path: DocumentPath,
  report: Context["report"],
): void {
  if (space.seen.has(name)) {
    report(path, "duplicate-name", `${name} is declared twice.`);
  }
  space.seen.add(name);
}

/** What checks one kind of declaration: the document, the context its blocks are checked in and the namespace parameters and kinds share. */
type DeclarationCheck = (document: MotesDocument, c: Context, names: Namespace) => void;

/** The kinds of expression a size may hold besides a number and a parameter: arithmetic and maths over them, which the model API computes when a world is built from the parameters alone. */
const SIZE_KINDS: ReadonlySet<ExpressionKind> = new Set<ExpressionKind>([
  "arith",
  "math",
  "number",
  "param",
  "rem",
]);

/**
 * The operands of the kinds of expression a size may hold.
 * @param node - An expression that is not a number.
 * @returns Each operand with its member's name; none for a kind that has no operands a size reads.
 */
function sizeOperands(
  node: Exclude<Expression, number>,
): readonly (readonly [string, Expression | undefined])[] {
  if (node.k === "arith" || node.k === "rem") {
    return [
      ["a", node.a],
      ["b", node.b],
    ];
  }
  if (node.k === "math") {
    return [
      ["x", node.x],
      ["y", node.y],
    ];
  }

  return [];
}

/**
 * The expressions a size holds, at any depth, that it may not: anything but numbers, parameters, arithmetic and maths.
 * @param node - The size.
 * @param path - Its path.
 * @returns Each such expression's kind and path.
 */
function sizeOutsiders(
  node: Expression,
  path: DocumentPath,
): { kind: string; path: DocumentPath }[] {
  if (typeof node === "number") {
    return [];
  }
  const found = SIZE_KINDS.has(node.k) ? [] : [{ kind: node.k, path }];

  return [
    ...found,
    ...sizeOperands(node).flatMap(([key, child]) =>
      child === undefined ? [] : sizeOutsiders(child, [...path, key]),
    ),
  ];
}

function checkSize(size: Expression, path: DocumentPath, c: Context): void {
  if (typeof size === "number") {
    if (!Number.isInteger(size) || size < 1) {
      c.report(path, "space-size", `${String(size)} is not a whole number of at least 1.`);
    }

    return;
  }
  if (size.k === "param") {
    const parameter = c.model.params.get(size.name);
    if (parameter === undefined) {
      c.report(path, "unknown-parameter", `The parameter ${size.name} is not declared.`);
    } else if (parameter.t !== "int" || parameter.min < 1) {
      c.report(
        path,
        "space-size",
        `${size.name} is not an integer parameter with a smallest value of at least 1.`,
      );
    }

    return;
  }
  const outsiders = sizeOutsiders(size, path);
  for (const outsider of outsiders) {
    c.report(
      outsider.path,
      "space-size",
      `A computed size reads numbers, parameters, arithmetic and maths only, not ${outsider.kind}.`,
    );
  }
  if (outsiders.length === 0) {
    asNumber(size, path, c, "A size");
  }
}

/** The fewest nodes a ring can have: one reach on each side takes two links, and a node's neighbours are distinct from it and from each other. */
const MIN_NODES = 4;
/** The links to each side a ring holds besides its own: a node, itself, and the node either side of it. */
const RING_SLACK = 2;
/** The least and greatest rewiring, a probability. */
const REWIRING_RANGE = [0, 1] as const;

/**
 * The least and greatest value a number or a numeric parameter can have, which a computed expression has none of.
 * @param node - A size or a rewiring.
 * @param c - The context.
 * @returns The bounds, or `undefined` for anything else.
 */
function boundsOf(node: Expression, c: Context): readonly [number, number] | undefined {
  if (typeof node === "number") {
    return [node, node];
  }
  if (node.k !== "param") {
    return undefined;
  }
  const parameter = c.model.params.get(node.name);

  return parameter === undefined || parameter.t === "choice"
    ? undefined
    : [parameter.min, parameter.max];
}

function checkNetwork(space: SmallWorldSpace, path: DocumentPath, c: Context): void {
  checkSize(space.nodes, [...path, "nodes"], c);
  checkSize(space.reach, [...path, "reach"], c);
  if (typeof space.rewiring !== "number" && space.rewiring.k !== "param") {
    const outsiders = sizeOutsiders(space.rewiring, [...path, "rewiring"]);
    for (const outsider of outsiders) {
      c.report(
        outsider.path,
        "space-size",
        `A computed rewiring reads numbers, parameters, arithmetic and maths only, not ${outsider.kind}.`,
      );
    }
    if (outsiders.length === 0) {
      asNumber(space.rewiring, [...path, "rewiring"], c, "The rewiring");
    }
  } else if (typeof space.rewiring !== "number" && !c.model.params.has(space.rewiring.name)) {
    c.report(
      [...path, "rewiring"],
      "unknown-parameter",
      `The parameter ${space.rewiring.name} is not declared.`,
    );
  }
  const nodes = boundsOf(space.nodes, c);
  const reach = boundsOf(space.reach, c);
  const rewiring = boundsOf(space.rewiring, c);
  if (nodes !== undefined && nodes[1] < MIN_NODES) {
    c.report(
      [...path, "nodes"],
      "network-space",
      `A network has at least ${String(MIN_NODES)} nodes, and ${String(nodes[1])} is the most it can have.`,
    );
  }
  if (nodes !== undefined && reach !== undefined && nodes[1] < RING_SLACK * reach[0] + RING_SLACK) {
    c.report(
      [...path, "nodes"],
      "network-space",
      `A ring of at most ${String(nodes[1])} nodes cannot hold even ${String(reach[0])} links on each side, which needs at least ${String(RING_SLACK * reach[0] + RING_SLACK)} nodes.`,
    );
  }
  if (
    rewiring !== undefined &&
    (rewiring[1] < REWIRING_RANGE[0] || rewiring[0] > REWIRING_RANGE[1])
  ) {
    c.report(
      [...path, "rewiring"],
      "network-space",
      `The rewiring is a probability from ${String(REWIRING_RANGE[0])} to ${String(REWIRING_RANGE[1])}, and it can be from ${String(rewiring[0])} to ${String(rewiring[1])}.`,
    );
  }
}

/** The coordinates of a position in a space: one for each axis of a lattice, one for a network's node and three for the point of a sphere, a topopolis or a star system. */
function spaceAxes(space: Space): number {
  if (isSmallWorld(space)) {
    return 1;
  }

  return isSphere(space) || isTopopolis(space) || isRingSystem(space)
    ? SPHERE_AXES
    : space.sizes.length;
}

/** What a space is, for the blocks that read a topopolis or a star system. */
function spaceShape(space: Space): TierModel["shape"] {
  if (isSmallWorld(space)) {
    return "smallWorld";
  }
  if (isSphere(space)) {
    return "sphere";
  }
  if (isTopopolis(space)) {
    return "topopolis";
  }

  return isRingSystem(space) ? "ringSystem" : "lattice";
}

/**
 * The most cells a space can have over every value of its parameters, as far as its sizes are numbers and numeric parameters; a computed size counts as its least, 1, since nothing bounds it here.
 * @param space - The space.
 * @param c - The context.
 * @returns The most cells.
 */
function mostCells(space: Space, c: Context): number {
  const most = (size: Expression): number => boundsOf(size, c)?.[1] ?? 1;
  if (isTopopolis(space)) {
    return most(space.segments) * most(space.axial) * most(space.circ) * most(space.shells);
  }
  if (isSmallWorld(space)) {
    return most(space.nodes);
  }
  if (isSphere(space)) {
    const frequency = most(space.frequency);

    return SPHERE_FACES * frequency * frequency + SPHERE_POLES;
  }
  if (isRingSystem(space)) {
    return space.bodies.length + space.sectors + RING_DOCKS;
  }

  return space.sizes.reduce<number>((product, size) => product * most(size), 1);
}

function checkSpace(space: Space, path: DocumentPath, c: Context): void {
  if (isSmallWorld(space)) {
    checkNetwork(space, path, c);

    return;
  }
  if (isSphere(space)) {
    checkSize(space.frequency, [...path, "frequency"], c);

    return;
  }
  if (isTopopolis(space)) {
    for (const axis of ["segments", "axial", "circ", "shells"] as const) {
      checkSize(space[axis], [...path, axis], c);
    }

    return;
  }
  if (isRingSystem(space)) {
    const ring = c.model.tierIds.get(space.ring);
    if (ring === undefined || c.model.tiers[ring]?.shape !== "topopolis") {
      c.report(
        [...path, "ring"],
        "tier-structure",
        `The ring of ${space.star} is ${space.ring}, which is not a tier whose space is a topopolis.`,
      );
    }

    return;
  }
  const { edge } = space;
  if (typeof edge !== "string") {
    expression(edge, [...path, "edge"], c);
  }
  space.sizes.forEach((size, index) => {
    checkSize(size, [...path, "sizes", index], c);
  });
  const { nbr } = space;
  if (typeof nbr === "string") {
    return;
  }
  const parameter = c.model.params.get(nbr.name);
  if (parameter === undefined) {
    c.report([...path, "nbr"], "unknown-parameter", `The parameter ${nbr.name} is not declared.`);
  } else if (
    parameter.t !== "choice" ||
    !parameter.choices.every((choice) => choice === "moore" || choice === "von-neumann")
  ) {
    c.report(
      [...path, "nbr"],
      "space-neighbourhood",
      `${nbr.name} is not a choice parameter whose choices are all "moore" or "von-neumann".`,
    );
  }
}

/**
 * The context of a tier's own blocks: its space and patches, and only its own kinds.
 * @param c - The document's context.
 * @param tier - The tier's index.
 * @returns The context.
 */
function inTier(c: Context, tier: number): Context {
  return { ...c, reach: new Set([tier]), tier };
}

/**
 * Checks a ledger of a coupling: a conserved field of the parent's tier and one of the child's, with one quantum.
 * @param ledger - The ledger.
 * @param path - Its path.
 * @param c - The coupling's context.
 * @param tiers - The parent's and the child's tier.
 */
function checkLedger(
  ledger: Coupling["ledgers"][number],
  path: DocumentPath,
  c: Context,
  tiers: readonly [number | undefined, number | undefined],
): void {
  const exponents = (["from", "to"] as const).map((end, index) => {
    const at = [...path, end];
    const kind = kindNamed(ledger[end].kind, [...at, "kind"], c);
    const field =
      kind === undefined ? undefined : fieldNamed(kind, ledger[end].field, [...at, "field"], c);
    if (kind !== undefined && c.model.kindTiers.get(kind.id) !== tiers[index]) {
      c.report(
        [...at, "kind"],
        "ledger-field",
        `${kind.id} is not a kind of the coupling's ${index === 0 ? "parent" : "child"}.`,
      );
    }

    return field?.t === "conserved" || (field?.t === "generated" && field.exp !== undefined)
      ? field.exp
      : undefined;
  });
  const [high, low] = exponents;
  if (high === undefined || high !== low) {
    c.report(
      path,
      "ledger-field",
      `A ledger joins two conserved fields of one quantum, not ${ledger.from.kind}.${ledger.from.field} and ${ledger.to.kind}.${ledger.to.field}.`,
    );
  }
}

function checkCoupling(coupling: Coupling, path: DocumentPath, c: Context): void {
  const parent = c.model.tierIds.get(coupling.parent);
  const child = c.model.tierIds.get(coupling.child);
  for (const [end, tier] of [
    ["parent", parent],
    ["child", child],
  ] as const) {
    if (tier === undefined) {
      c.report([...path, end], "tier-structure", `${coupling[end]} is not a tier.`);
    }
  }
  if (parent !== undefined && parent === child) {
    c.report([...path, "child"], "tier-structure", "A coupling joins two different tiers.");
  }
  const inside: Context = {
    ...c,
    coupling: true,
    reach: new Set([parent, child].filter((tier) => tier !== undefined)),
    tier: child ?? 0,
  };
  coupling.ledgers.forEach((ledger, index) => {
    checkLedger(ledger, [...path, "ledgers", index], inside, [parent, child]);
  });
  body(coupling.down, [...path, "down"], inside, new Scope(undefined));
  body(coupling.up, [...path, "up"], inside, new Scope(undefined));
}

/** One check per kind of declaration; the mapped type makes this table exactly the kinds the schema defines, and the checks run in this order. */
const declarationChecks: Record<DeclarationKind, DeclarationCheck> = {
  model: () => undefined,
  parameter: (document, c, names) => {
    document.params.forEach((parameter, index) => {
      declareUnreserved(names, parameter.id, ["params", index, "id"], c.report);
      checkParameter(parameter, ["params", index], c.report);
    });
  },
  tier: (document, c, names) => {
    const tiers = tiersOf(document);
    if (tiers.length > 1 && document.tier === undefined) {
      c.report(["tiers"], "tier-structure", "A document of tiers names its first tier.");
    }
    if (tiers.length === 1 && document.tier !== undefined) {
      c.report(["tier"], "tier-structure", "A document of one world has no tier names.");
    }
    tiers.forEach((tier, index) => {
      if (tier.id !== undefined) {
        declareName(
          names,
          tier.id,
          [...tierPath(tier, index), index === 0 ? "tier" : "id"],
          c.report,
        );
      }
    });
  },
  space: (document, c) => {
    tiersOf(document).forEach((tier, index) => {
      checkSpace(tier.space, [...tier.path, "space"], inTier(c, index));
    });
  },
  kind: (document, c, names) => {
    tiersOf(document).forEach((tier) => {
      tier.kinds.forEach((kind, index) => {
        declareName(names, kind.id, [...tier.path, "kinds", index, "id"], c.report);
      });
      tier.kinds
        .filter((kind) => kind.patch)
        .slice(1)
        .forEach((kind) => {
          c.report(
            [...tier.path, "kinds", tier.kinds.indexOf(kind), "patch"],
            "patch-kind-count",
            `${kind.id} is a second patches kind; a tier has at most one.`,
          );
        });
    });
  },
  field: (document, c) => {
    tiersOf(document).forEach((tier, tierIndex) => {
      tier.kinds.forEach((kind, index) => {
        const fieldNames = namespace([...RESERVED_IDENTIFIERS, ...RESERVED_FIELD_NAMES]);
        kind.fields.forEach((field, at) => {
          const path = [...tier.path, "kinds", index, "fields", at];
          declareName(fieldNames, field.id, [...path, "id"], c.report);
          checkField(field, path, c.report);
          if (field.t === "generated") {
            checkGenerated(field, kind, [...path, "e"], inTier(c, tierIndex));
          }
        });
      });
    });
  },
  setup: (document, c) => {
    tiersOf(document).forEach((tier, index) => {
      if (tier.setup !== undefined) {
        body(
          tier.setup.body,
          [...tier.path, "setup", "body"],
          inTier(c, index),
          new Scope(undefined),
        );
      }
    });
  },
  routine: (document, c, names) => {
    const recursive = recursiveRoutines(document.routines);
    document.routines.forEach((routine, index) => {
      declareName(names, routine.id, ["routines", index, "id"], c.report);
      if (recursive.has(routine.id)) {
        c.report(
          ["routines", index, "id"],
          "routine-recursion",
          `${routine.id} calls itself, directly or through other routines.`,
        );
      }
      checkRoutine(routine, ["routines", index], c);
    });
  },
  rule: (document, c) => {
    const ruleNames = namespace([]);
    tiersOf(document).forEach((tier, tierIndex) => {
      tier.rules.forEach((rule, index) => {
        const path = [...tier.path, "rules", index];
        declareName(ruleNames, rule.name, [...path, "name"], c.report);
        checkRule(rule, path, inTier(c, tierIndex));
      });
    });
  },
  coupling: (document, c) => {
    const couplingNames = namespace([]);
    (document.couplings ?? []).forEach((coupling, index) => {
      declareName(couplingNames, coupling.name, ["couplings", index, "name"], c.report);
      checkCoupling(coupling, ["couplings", index], c);
    });
  },
  metric: (document, c) => {
    const metricNames = namespace([]);
    document.metrics.forEach((metric, index) => {
      declareName(metricNames, metric.id, ["metrics", index, "id"], c.report);
      checkMetric(metric, ["metrics", index], c);
    });
  },
  layer: (document, c) => {
    document.layers.forEach((layer, index) => {
      checkLayer(layer, ["layers", index], c);
    });
  },
  agentLayer: (document, c) => {
    document.agentLayers.forEach((layer, index) => {
      checkAgentLayer(layer, ["agentLayers", index], c);
    });
  },
};

function isDeclarationKind(key: string): key is DeclarationKind {
  return Object.hasOwn(declarationChecks, key);
}

/** The kinds of declaration the validator has a check for: the keys of its table, which the schema's kinds must equal. */
export const VALIDATED_DECLARATION_KINDS: readonly DeclarationKind[] =
  Object.keys(declarationChecks).filter(isDeclarationKind);

/**
 * Checks everything the schema cannot: that the names a document uses are declared and unique, that every block gets the type it takes, that a rule's mode allows what it does, and that a layer draws what exists.
 * @param document - A document that has the schema's shape.
 * @returns The findings in the order of the declaration kinds, each with a path into the document and the rule broken; empty when the document is valid.
 */
export function validateDocument(document: MotesDocument): readonly Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  const report: Context["report"] = (path, rule, message) => {
    diagnostics.push({ message, path, rule });
  };
  const tiers = tiersOf(document);
  const kinds = tiers.flatMap((tier, index) => tier.kinds.map((kind) => ({ index, kind })));
  const params = new Map(document.params.map((parameter) => [parameter.id, parameter]));
  const base: Context = {
    coupling: false,
    generator: false,
    metric: false,
    mode: "setup",
    model: {
      kindTiers: new Map(kinds.map(({ index, kind }) => [kind.id, index])),
      kinds: new Map(kinds.map(({ kind }) => [kind.id, kind])),
      params,
      routines: routineInfos(document.routines),
      tierIds: new Map(
        tiers.flatMap((tier, index) => (tier.id === undefined ? [] : [[tier.id, index] as const])),
      ),
      tiers: [],
    },
    nest: { depth: 0, product: 1 },
    reach: "all",
    report,
    returns: false,
    scope: new Scope(undefined),
    tier: 0,
    visited: undefined,
  };
  const context: Context = {
    ...base,
    model: {
      ...base.model,
      tiers: tiers.map((tier) => ({
        axes: spaceAxes(tier.space),
        dense: mostCells(tier.space, base) > MAX_DENSE_VISIT,
        patch: tier.kinds.find((kind) => kind.patch),
        shape: spaceShape(tier.space),
      })),
    },
  };
  const names = namespace(RESERVED_IDENTIFIERS);
  for (const check of Object.values(declarationChecks)) {
    check(document, context, names);
  }

  return diagnostics;
}
