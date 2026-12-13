import { categoricalClassCount } from "../web/palettes.ts";
import { RESERVED_FIELD_NAMES, RESERVED_IDENTIFIERS } from "./identifiers.ts";
import { expression } from "./validate-expressions.ts";
import { body } from "./validate-statements.ts";
import { Scope, expect, fieldNamed, kindNamed } from "./validate-context.ts";
import type { Diagnostic, DocumentPath } from "./diagnostics.ts";
import type { AgentLayer, Field, Layer, Metric, MotesDocument, Parameter, Rule } from "./schema.ts";
import type { Context, Model } from "./validate-context.ts";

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

function checkLayer(layer: Layer, path: DocumentPath, c: Context): void {
  const kind = kindNamed(layer.kind, [...path, "kind"], c);
  if (kind !== undefined) {
    if (!kind.patch) {
      c.report(
        [...path, "kind"],
        "wrong-kind-class",
        `${kind.id} is an agents kind, and a layer draws patches.`,
      );
    }
    fieldNamed(kind, layer.field, [...path, "field"], c);
  }
  checkRange(layer.range, [...path, "range"], c);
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
    if (layer.heading.length !== c.model.axes) {
      c.report(
        [...path, "heading"],
        "position-arity",
        `A heading has ${String(c.model.axes)} fields, one per axis of the space, not ${String(layer.heading.length)}.`,
      );
    }
  }
}

function checkMetric(metric: Metric, path: DocumentPath, c: Context): void {
  const type = expression(metric.e, [...path, "e"], { ...c, metric: true });
  expect(type, "number", c, { path: [...path, "e"], what: "A metric's reporter" });
}

function checkRule(rule: Rule, path: DocumentPath, c: Context): void {
  const kind = kindNamed(rule.on, [...path, "on"], c);
  if (kind === undefined) {
    return;
  }
  body(
    rule.body,
    [...path, "body"],
    { ...c, mode: rule.mode, visited: kind },
    new Scope(undefined),
  );
}

/** The names declared in one namespace, and the words none of them may be. */
interface Namespace {
  readonly reserved: readonly string[];
  readonly seen: Set<string>;
}

function namespace(reserved: readonly string[]): Namespace {
  return { reserved, seen: new Set() };
}

function declareName(
  space: Namespace,
  name: string,
  path: DocumentPath,
  report: Context["report"],
): void {
  if (space.seen.has(name)) {
    report(path, "duplicate-name", `${name} is declared twice.`);
  }
  space.seen.add(name);
  if (space.reserved.includes(name)) {
    report(path, "reserved-identifier", `${name} is a reserved name.`);
  }
}

/**
 * Checks everything the schema cannot: that the names a document uses are declared and unique, that every block gets the type it takes, that a rule's mode allows what it does, and that a layer draws what exists.
 * @param document - A document that has the schema's shape.
 * @returns The findings in document order, each with a path into the document and the rule broken; empty when the document is valid.
 */
export function validateDocument(document: MotesDocument): readonly Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  const report: Context["report"] = (path, rule, message) => {
    diagnostics.push({ message, path, rule });
  };

  const names = namespace(RESERVED_IDENTIFIERS);
  document.params.forEach((parameter, index) => {
    declareName(names, parameter.id, ["params", index, "id"], report);
    checkParameter(parameter, ["params", index], report);
  });
  document.kinds.forEach((kind, index) => {
    declareName(names, kind.id, ["kinds", index, "id"], report);
    const fieldNames = namespace([...RESERVED_IDENTIFIERS, ...RESERVED_FIELD_NAMES]);
    kind.fields.forEach((field, at) => {
      const path = ["kinds", index, "fields", at];
      declareName(fieldNames, field.id, [...path, "id"], report);
      checkField(field, path, report);
    });
  });
  const patchKinds = document.kinds.filter((kind) => kind.patch);
  patchKinds.slice(1).forEach((kind) => {
    report(
      ["kinds", document.kinds.indexOf(kind), "patch"],
      "patch-kind-count",
      `${kind.id} is a second patches kind; a model has at most one.`,
    );
  });

  const params = new Map(document.params.map((parameter) => [parameter.id, parameter]));
  document.space.sizes.forEach((size, index) => {
    if (typeof size === "number") {
      return;
    }
    const parameter = params.get(size.name);
    if (parameter === undefined) {
      report(
        ["space", "sizes", index],
        "unknown-parameter",
        `The parameter ${size.name} is not declared.`,
      );
    } else if (parameter.t !== "int" || parameter.min < 1) {
      report(
        ["space", "sizes", index],
        "space-size",
        `${size.name} is not an integer parameter with a smallest value of at least 1.`,
      );
    }
  });

  const model: Model = {
    axes: document.space.sizes.length,
    kinds: new Map(document.kinds.map((kind) => [kind.id, kind])),
    params,
    patch: patchKinds[0],
  };
  const base: Context = {
    metric: false,
    mode: "setup",
    model,
    report,
    scope: new Scope(undefined),
    visited: undefined,
  };

  body(document.setup.body, ["setup", "body"], base, new Scope(undefined));
  const ruleNames = namespace([]);
  document.rules.forEach((rule, index) => {
    declareName(ruleNames, rule.name, ["rules", index, "name"], report);
    checkRule(rule, ["rules", index], base);
  });
  const metricNames = namespace([]);
  document.metrics.forEach((metric, index) => {
    declareName(metricNames, metric.id, ["metrics", index, "id"], report);
    checkMetric(metric, ["metrics", index], base);
  });
  document.layers.forEach((layer, index) => {
    checkLayer(layer, ["layers", index], base);
  });
  document.agentLayers.forEach((layer, index) => {
    checkAgentLayer(layer, ["agentLayers", index], base);
  });

  return diagnostics;
}
