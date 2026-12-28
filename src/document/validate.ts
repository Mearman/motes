import { categoricalClassCount } from "../web/palettes.ts";
import { isRingSystem, tiersOf } from "./schema.ts";
import { MAX_DENSE_VISIT } from "./loop-bounds.ts";
import { RESERVED_FIELD_NAMES, RESERVED_IDENTIFIERS } from "./identifiers.ts";
import { asNumber, expression } from "./validate-expressions.ts";
import { body, declareLocal } from "./validate-statements.ts";
import { routineUses } from "./validate-places.ts";
import { recursiveRoutines, routineInfos } from "./validate-routines.ts";
import {
  checkSpace,
  mostCells,
  sizeOutsiders,
  spaceAxes,
  spaceShape,
  standsFor,
} from "./validate-space.ts";
import {
  Scope,
  axesText,
  declaredTy,
  describe,
  expect,
  fieldNamed,
  holdsAxes,
  kindNamed,
  same,
} from "./validate-context.ts";
import type { Diagnostic, DocumentPath } from "./diagnostics.ts";
import type {
  AgentLayer,
  Constant,
  Coupling,
  DeclarationKind,
  Field,
  Kind,
  Layer,
  Metric,
  MotesDocument,
  Parameter,
  Projection,
  Routine,
  Rule,
  TierView,
} from "./schema.ts";
import type { Context, Use } from "./validate-context.ts";
import type { Expression } from "./schema-nodes.ts";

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

/**
 * Checks a constant's value: numbers, numeric parameters, the constants declared before it, and arithmetic and maths over them.
 * @param constant - The constant.
 * @param path - Its path.
 * @param c - The context, whose constants are those declared before it.
 */
function checkConstant(constant: Constant, path: DocumentPath, c: Context): void {
  const at = [...path, "e"];
  const outsiders = sizeOutsiders(constant.e, at);
  for (const outsider of outsiders) {
    c.report(
      outsider.path,
      "constant-value",
      `A constant reads numbers, parameters, constants, arithmetic and maths only, not ${outsider.kind}.`,
    );
  }
  if (outsiders.length === 0) {
    asNumber(constant.e, at, c, "A constant's value");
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
  checkRange(layer.range, [...path, "range"], c);
}

/**
 * Checks one end of a layer's range: a number, a numeric parameter, a constant, or arithmetic and maths over them, which the model API evaluates when a world is built.
 * @param given - The end.
 * @param path - Its path.
 * @param c - The context.
 */
function checkBound(given: Expression, path: DocumentPath, c: Context): void {
  const bound = standsFor(given, c);
  if (typeof bound === "number") {
    return;
  }
  if (bound.k === "param" && c.model.params.get(bound.name)?.t === "choice") {
    c.report(path, "layer-range", `${bound.name} is a choice parameter, not a number.`);

    return;
  }
  const outsiders = sizeOutsiders(given, path);
  for (const outsider of outsiders) {
    c.report(
      outsider.path,
      "layer-range",
      `An end of a layer's range reads numbers, parameters, constants, arithmetic and maths only, not ${outsider.kind}.`,
    );
  }
  if (outsiders.length === 0) {
    asNumber(given, path, c, "An end of a layer's range");
  }
}

/**
 * Checks the range of a layer, or of an agent layer's colour or size: each end, and that the low one is below the high one where both stand for numbers. A world whose parameters put them otherwise is refused when it is built.
 * @param range - The range.
 * @param path - Its path.
 * @param c - The context.
 */
function checkRange(range: Layer["range"], path: DocumentPath, c: Context): void {
  if (range === "auto") {
    return;
  }
  range.forEach((end, index) => {
    checkBound(end, [...path, index], c);
  });
  const [low, high] = [standsFor(range[0], c), standsFor(range[1], c)];
  if (typeof low === "number" && typeof high === "number" && !(low < high)) {
    c.report(
      path,
      "layer-range",
      `The range ${String(low)} to ${String(high)} has its low end at or above its high end.`,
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
    if (axes !== undefined && !holdsAxes(axes, layer.heading.length)) {
      c.report(
        [...path, "heading"],
        "position-arity",
        `A heading has ${axesText(axes)} fields, one per axis of the space, not ${String(layer.heading.length)}.`,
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
        type: declaredTy(param),
      },
      [...path, "params", index, "name"],
      inside,
    );
    if ("kind" in param) {
      kindNamed(param.kind, [...path, "params", index, "kind"], c);
    }
  });
  body(routine.body, [...path, "body"], inside, scope);
  if (routine.t === "reporter") {
    checkResult(routine, path, inside);
    if (c.model.routines.get(routine.id)?.writes === true) {
      c.report(path, "reporter-effect", `The reporter ${routine.id} writes.`);
    }
  }
}

/**
 * Checks that a reporter's value is what it says it gives, a mote or a list of motes of the kind it names.
 * @param routine - The reporter.
 * @param path - Its path.
 * @param c - The context of its body, whose locals its value reads.
 */
function checkResult(
  routine: Extract<Routine, { readonly t: "reporter" }>,
  path: DocumentPath,
  c: Context,
): void {
  const { gives } = routine;
  const wanted = declaredTy(gives);
  if (typeof gives === "object") {
    kindNamed(gives.kind, [...path, "gives", "kind"], c);
  }
  const at = [...path, "e"];
  const type = expression(routine.e, at, c);
  const matches = expect(type, wanted.t, c, { path: at, what: "A reporter's result" });
  if (matches && type !== undefined && !same(type, wanted)) {
    c.report(
      at,
      "kind-mismatch",
      `${routine.id} gives a ${describe(wanted)}, and its result is a ${describe(type)}.`,
    );
  }
}

/**
 * Reads what a call of each routine does that the engine allows in some places only, each routine after those it calls.
 * @param c - The context.
 * @returns The context with every routine's uses. A routine that calls itself, which the recursion check reports, adds nothing by that call.
 */
function withRoutineUses(c: Context): Context {
  const found = new Map<string, readonly Use[]>();
  const inside: Context = {
    ...c,
    model: { ...c.model, usesOf: (name) => found.get(name) ?? [] },
  };
  const read = (name: string): void => {
    const info = c.model.routines.get(name);
    if (info === undefined || found.has(name)) {
      return;
    }
    found.set(name, []);
    info.calls.forEach(read);
    const uses: Use[] = [];
    checkRoutine(info.routine, [], { ...inside, report: () => undefined, uses });
    found.set(name, routineUses(info.routine, uses));
  };
  [...c.model.routines.keys()].forEach(read);

  return inside;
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
    report(
      path,
      "reserved-identifier",
      `${name} is a keyword or a name of the model API; choose another name.`,
    );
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

/** What checks one kind of declaration: the document, the context its blocks are checked in and the namespace parameters, constants and kinds share. */
type DeclarationCheck = (document: MotesDocument, c: Context, names: Namespace) => void;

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

/**
 * Checks a reporter a projection names: that it exists, gives a number, takes only numbers and as many as the projection gives it, and neither draws nor writes.
 * @param name - The reporter.
 * @param takes - How many numbers it is given.
 * @param path - Where it is named.
 * @param c - The context.
 */
function checkProjectionReporter(
  name: string,
  takes: number,
  path: DocumentPath,
  c: Context,
): void {
  const info = c.model.routines.get(name);
  if (info === undefined) {
    c.report(path, "unknown-routine", `The reporter ${name} is not declared.`);

    return;
  }
  const { draws, routine, writes } = info;
  if (
    routine.t !== "reporter" ||
    routine.gives !== "number" ||
    routine.params.length !== takes ||
    routine.params.some((param) => param.t !== "number") ||
    draws ||
    writes
  ) {
    c.report(
      path,
      "projection-reporter",
      `${name} is not a reporter that gives a number from ${takes === 1 ? "one number" : `${String(takes)} numbers`} without drawing or writing.`,
    );
  }
}

/** How many numbers a reporter of a field elsewhere is given: the segment, and the cell's axial, circumferential and radial place. */
const CELL_NUMBERS = 4;

function checkProjection(projection: Projection, path: DocumentPath, c: Context): void {
  const { elsewhere = [], focus, ring, segment, window } = projection;
  const topopolis = (name: string, at: DocumentPath): number | undefined => {
    const tier = c.model.tierIds.get(name);
    if (tier === undefined || c.model.tiers[tier]?.shape !== "topopolis") {
      c.report(at, "projection-window", `${name} is not a tier whose space is a topopolis.`);
    }

    return tier;
  };
  topopolis(ring, [...path, "ring"]);
  const windowTier = window === undefined ? undefined : topopolis(window, [...path, "window"]);
  if ((window === undefined) !== (segment === undefined)) {
    c.report(
      [...path, window === undefined ? "segment" : "window"],
      "projection-window",
      "A window comes with the reporter of the ring's segment each of its segments is.",
    );
  }
  if (window === undefined) {
    for (const member of ["focus", "elsewhere"] as const) {
      if (projection[member] !== undefined) {
        c.report(
          [...path, member],
          "projection-window",
          `A projection gives ${member} only with a window.`,
        );
      }
    }
  }
  if (focus !== undefined) {
    const parameter = c.model.params.get(focus);
    if (parameter === undefined) {
      c.report([...path, "focus"], "unknown-parameter", `The parameter ${focus} is not declared.`);
    } else if (parameter.t !== "int") {
      c.report([...path, "focus"], "projection-window", `${focus} is not a whole number.`);
    }
  }
  const patchField = (
    ref: Readonly<NonNullable<Projection["alert"]>>,
    at: DocumentPath,
    holds: (tier: number) => boolean,
    what: string,
  ): void => {
    const kind = kindNamed(ref.kind, [...at, "kind"], c);
    if (kind === undefined) {
      return;
    }
    fieldNamed(kind, ref.field, [...at, "field"], c);
    const tier = c.model.kindTiers.get(kind.id);
    if (!kind.patch || tier === undefined || !holds(tier)) {
      c.report([...at, "kind"], "projection-field", `${kind.id} is not a patch of ${what}.`);
    }
  };
  for (const member of ["temperature", "alert", "population"] as const) {
    const ref = projection[member];
    if (ref !== undefined) {
      patchField(
        ref,
        [...path, member],
        (tier) => c.model.tiers[tier]?.ring === ring,
        `the star system around ${ring}`,
      );
    }
  }
  for (const member of ["segment", "day", "climate", "template"] as const) {
    const name = projection[member];
    if (name !== undefined) {
      checkProjectionReporter(name, 1, [...path, member], c);
    }
  }
  elsewhere.forEach((entry, index) => {
    const at = [...path, "elsewhere", index];
    if (windowTier !== undefined) {
      patchField(entry.field, [...at, "field"], (tier) => tier === windowTier, "the window");
    }
    const { field, kind } = entry.field;
    if (
      elsewhere.findIndex((other) => other.field.kind === kind && other.field.field === field) !==
      index
    ) {
      c.report([...at, "field"], "projection-field", `${kind}.${field} is given twice.`);
    }
    checkProjectionReporter(entry.reporter, CELL_NUMBERS, [...at, "reporter"], c);
  });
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
  constant: (document, c, names) => {
    const before = new Map<string, Constant>();
    const constants = document.constants ?? [];
    constants.forEach((constant, index) => {
      const path = ["constants", index];
      const below = new Set(constants.slice(index).map(({ id }) => id));
      declareName(names, constant.id, [...path, "id"], c.report);
      checkConstant(constant, path, {
        ...c,
        model: { ...c.model, checking: { below, name: constant.id }, constants: before },
      });
      before.set(constant.id, constant);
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
  projection: (document, c) => {
    if (document.projection !== undefined) {
      checkProjection(document.projection, ["projection"], c);
    }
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
      checking: undefined,
      constants: new Map((document.constants ?? []).map((constant) => [constant.id, constant])),
      kindTiers: new Map(kinds.map(({ index, kind }) => [kind.id, index])),
      kinds: new Map(kinds.map(({ kind }) => [kind.id, kind])),
      params,
      routines: routineInfos(document.routines),
      tierIds: new Map(
        tiers.flatMap((tier, index) => (tier.id === undefined ? [] : [[tier.id, index] as const])),
      ),
      tiers: [],
      usesOf: () => [],
    },
    nest: { depth: 0, product: 1 },
    reach: "all",
    report,
    returns: false,
    scope: new Scope(undefined),
    tier: 0,
    uses: undefined,
    visited: undefined,
  };
  const context = withRoutineUses({
    ...base,
    model: {
      ...base.model,
      tiers: tiers.map((tier) => ({
        axes: spaceAxes(tier.space, base),
        dense: mostCells(tier.space, base) > MAX_DENSE_VISIT,
        patch: tier.kinds.find((kind) => kind.patch),
        ring: isRingSystem(tier.space) ? tier.space.ring : undefined,
        shape: spaceShape(tier.space),
      })),
    },
  });
  const names = namespace(RESERVED_IDENTIFIERS);
  for (const check of Object.values(declarationChecks)) {
    check(document, context, names);
  }

  return diagnostics;
}
