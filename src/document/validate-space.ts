import {
  isContinuous,
  isHex,
  isRingSystem,
  isSmallWorld,
  isSphere,
  isTopopolis,
} from "./schema.ts";
import { asNumber, expression } from "./validate-expressions.ts";
import type { DocumentPath } from "./diagnostics.ts";
import type { SmallWorldSpace, Space, TopopolisSpace } from "./schema.ts";
import type { AxisCount, Context, TierModel } from "./validate-context.ts";
import type { Expression, ExpressionKind } from "./schema-nodes.ts";

/** The coordinates of a point of the unit sphere, a topopolis or a star system. */
const SPHERE_AXES = 3;
/** The coordinates of a point of the plane a hexagonal lattice tiles. */
const PLANE_AXES = 2;
/** A geodesic sphere of frequency f has ten f squared faces' worth of vertices plus the two poles. */
const SPHERE_FACES = 10;
const SPHERE_POLES = 2;
/** The docks a topopolis ring has, which its star system places one body at each of: the engine's `DOCK_COUNT`. */
const RING_DOCKS = 9;

/** The kinds of expression a size may hold: numbers, parameters, constants and arithmetic and maths over them, which the model API computes when a world is built from the parameters alone. */
const SIZE_KINDS: ReadonlySet<ExpressionKind> = new Set<ExpressionKind>([
  "arith",
  "const",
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
 * The expressions a size holds, at any depth, that it may not: anything but numbers, parameters, constants, arithmetic and maths.
 * @param node - The size.
 * @param path - Its path.
 * @returns Each such expression's kind and path.
 */
export function sizeOutsiders(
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

/**
 * What a constant stands for: the number, the parameter or the computed value at the end of the constants that name one another.
 * @param node - A size, a length or an end of a range.
 * @param c - The context.
 * @returns The expression, which is the node itself unless it names a constant; a constant that is not declared before the one that reads it stands for itself, which its own check reports.
 */
export function standsFor(node: Expression, c: Context): Expression {
  const names = [...c.model.constants.keys()];
  let found = node;
  let before = names.length;
  while (typeof found === "object" && found.k === "const") {
    const at = names.indexOf(found.name);
    const constant = c.model.constants.get(found.name);
    if (constant === undefined || at >= before) {
      return found;
    }
    before = at;
    found = constant.e;
  }

  return found;
}

function checkSize(given: Expression, path: DocumentPath, c: Context): void {
  const size = standsFor(given, c);
  if (typeof size === "number") {
    if (!Number.isInteger(size) || size < 1) {
      c.report(path, "space-size", `${String(size)} is not a whole number of at least 1.`);
    }

    return;
  }
  if (size.k === "param") {
    const parameter = c.model.params.get(size.name);
    if (parameter === undefined) {
      asNumber(given, path, c, "A size");
    } else if (parameter.t !== "int" || parameter.min < 1) {
      c.report(
        path,
        "space-size",
        `${size.name} is not an integer parameter with a smallest value of at least 1.`,
      );
    }

    return;
  }
  const outsiders = sizeOutsiders(given, path);
  for (const outsider of outsiders) {
    c.report(
      outsider.path,
      "space-size",
      `A computed size reads numbers, parameters, constants, arithmetic and maths only, not ${outsider.kind}.`,
    );
  }
  if (outsiders.length === 0) {
    asNumber(given, path, c, "A size");
  }
}

/**
 * Checks a length of a continuous space, its extent or its bin: a number, a numeric parameter or a computed size, finite and positive.
 * @param given - The length.
 * @param path - Its path.
 * @param c - The context.
 */
function checkLength(given: Expression, path: DocumentPath, c: Context): void {
  const length = standsFor(given, c);
  if (typeof length === "number") {
    if (!(Number.isFinite(length) && length > 0)) {
      c.report(path, "space-size", `${String(length)} is not a finite positive length.`);
    }

    return;
  }
  if (length.k === "param") {
    const parameter = c.model.params.get(length.name);
    if (parameter === undefined) {
      asNumber(given, path, c, "A length");
    } else if (parameter.t === "choice" || !(parameter.min > 0)) {
      c.report(
        path,
        "space-size",
        `${length.name} is not a numeric parameter whose smallest value is positive.`,
      );
    }

    return;
  }
  const outsiders = sizeOutsiders(given, path);
  for (const outsider of outsiders) {
    c.report(
      outsider.path,
      "space-size",
      `A computed length reads numbers, parameters, constants, arithmetic and maths only, not ${outsider.kind}.`,
    );
  }
  if (outsiders.length === 0) {
    asNumber(given, path, c, "A length");
  }
}

/** The fewest nodes a ring can have: one reach on each side takes two links, and a node's neighbours are distinct from it and from each other. */
const MIN_NODES = 4;
/** The links to each side a ring holds besides its own: a node, itself, and the node either side of it. */
const RING_SLACK = 2;
/** The least and greatest rewiring, a probability. */
const REWIRING_RANGE = [0, 1] as const;

/**
 * The least and greatest value a number, a numeric parameter or a constant that stands for one can have, which a computed expression has none of.
 * @param given - A size or a rewiring.
 * @param c - The context.
 * @returns The bounds, or `undefined` for anything else.
 */
function boundsOf(given: Expression, c: Context): readonly [number, number] | undefined {
  const node = standsFor(given, c);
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

/** The fewest segments a topopolis has, and what the cells around its tube are a multiple of when there is more than one, for its four rivers: the engine's `TopopolisSpace` takes no other. */
const MIN_SEGMENTS = 3;
const RIVERS = 4;

/**
 * Checks that some value of a topopolis's segments, and of the cells around it, makes one the engine builds.
 * @param space - The topopolis, whose sizes are checked as sizes apart from this.
 * @param path - Its path.
 * @param c - The context.
 */
function checkRing(space: TopopolisSpace, path: DocumentPath, c: Context): void {
  const whole = (size: Expression): readonly [number, number] | undefined => {
    const bounds = boundsOf(size, c);

    return bounds !== undefined && Number.isInteger(bounds[0]) && bounds[0] >= 1
      ? bounds
      : undefined;
  };
  const segments = whole(space.segments);
  if (segments !== undefined && segments[1] < MIN_SEGMENTS) {
    c.report(
      [...path, "segments"],
      "space-size",
      `A topopolis has at least ${String(MIN_SEGMENTS)} segments, and ${String(segments[1])} is the most it can have.`,
    );
  }
  const circ = whole(space.circ);
  if (circ !== undefined && circ[0] > 1 && Math.floor(circ[1] / RIVERS) * RIVERS < circ[0]) {
    c.report(
      [...path, "circ"],
      "space-size",
      `A topopolis has 1 cell around it or a multiple of ${String(RIVERS)}, and it can have only ${circ[0] === circ[1] ? String(circ[0]) : `from ${String(circ[0])} to ${String(circ[1])}`}.`,
    );
  }
}

function checkNetwork(space: SmallWorldSpace, path: DocumentPath, c: Context): void {
  checkSize(space.nodes, [...path, "nodes"], c);
  checkSize(space.reach, [...path, "reach"], c);
  const rewired = [...path, "rewiring"];
  const outsiders = sizeOutsiders(space.rewiring, rewired);
  for (const outsider of outsiders) {
    c.report(
      outsider.path,
      "space-size",
      `A computed rewiring reads numbers, parameters, constants, arithmetic and maths only, not ${outsider.kind}.`,
    );
  }
  if (outsiders.length === 0) {
    asNumber(space.rewiring, rewired, c, "The rewiring");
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

/**
 * The coordinates of a position in a space: one for each axis of a lattice, one for a network's node, two for the point of the plane a hexagonal lattice tiles, three for the point of a sphere, a topopolis or a star system, and the dimensions of a continuous space, which a parameter may choose from its range.
 * @param space - The space.
 * @param c - The context.
 * @returns The least and the most.
 */
export function spaceAxes(space: Space, c: Context): AxisCount {
  const exactly = (count: number): AxisCount => ({ least: count, most: count });
  if (isSmallWorld(space)) {
    return exactly(1);
  }
  if (isHex(space)) {
    return exactly(PLANE_AXES);
  }
  if (isContinuous(space)) {
    // A computed number of dimensions is known only when a world is built, so it holds any number of axes from 1.
    const [least, most] = boundsOf(space.dimensions, c) ?? [1, Number.POSITIVE_INFINITY];

    return { least, most };
  }

  return isSphere(space) || isTopopolis(space) || isRingSystem(space)
    ? exactly(SPHERE_AXES)
    : exactly(space.sizes.length);
}

/** What a space is, for the blocks that read a topopolis or a star system. */
export function spaceShape(space: Space): TierModel["shape"] {
  if (isSmallWorld(space)) {
    return "smallWorld";
  }
  if (isSphere(space)) {
    return "sphere";
  }
  if (isHex(space)) {
    return "hex";
  }
  if (isContinuous(space)) {
    return "continuous";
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
export function mostCells(space: Space, c: Context): number {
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
  if (isHex(space)) {
    return most(space.columns) * most(space.rows);
  }
  if (isContinuous(space)) {
    // The bins along an axis are the extent over the bin, rounded up; a computed bin counts as one bin along the axis.
    const least = (size: Expression): number | undefined => boundsOf(size, c)?.[0];
    const bin = least(space.bin);
    const extent = most(space.extent);
    const perAxis = bin === undefined || bin <= 0 ? 1 : Math.ceil(extent / bin);

    return perAxis ** most(space.dimensions);
  }

  return space.sizes.reduce<number>((product, size) => product * most(size), 1);
}

export function checkSpace(space: Space, path: DocumentPath, c: Context): void {
  if (isSmallWorld(space)) {
    checkNetwork(space, path, c);

    return;
  }
  if (isSphere(space)) {
    checkSize(space.frequency, [...path, "frequency"], c);

    return;
  }
  if (isHex(space)) {
    checkSize(space.columns, [...path, "columns"], c);
    checkSize(space.rows, [...path, "rows"], c);
    if (typeof space.edge !== "string") {
      expression(space.edge, [...path, "edge"], c);
    }

    return;
  }
  if (isContinuous(space)) {
    checkSize(space.dimensions, [...path, "dimensions"], c);
    checkLength(space.extent, [...path, "extent"], c);
    checkLength(space.bin, [...path, "bin"], c);
    if (typeof space.edge !== "string") {
      expression(space.edge, [...path, "edge"], c);
    }

    return;
  }
  if (isTopopolis(space)) {
    for (const axis of ["segments", "axial", "circ", "shells"] as const) {
      checkSize(space[axis], [...path, axis], c);
    }
    checkRing(space, path, c);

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
