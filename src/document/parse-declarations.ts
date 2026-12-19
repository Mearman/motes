import { RESERVED_FIELD_NAMES } from "./identifiers.ts";
import { expression, kindNamed } from "./parse-expressions.ts";
import { describe, literalNumber } from "./parse-literals.ts";
import { saltOf } from "./parse-callbacks.ts";
import { bound, modelCall, stringOf, tierCall, unbound, withTrivia } from "./parse-site.ts";
import { triviaOf } from "./parse-trivia.ts";
import { optionName, spell, unspell } from "./print-api.ts";
import { PALETTES } from "./schema.ts";
import type { DocumentPath } from "./diagnostics.ts";
import type { ParseContext } from "./parse-context.ts";
import type { Reading, Request, Site } from "./parse-site.ts";
import type { Expr, Range } from "./parse-syntax.ts";
import type { Expression } from "./schema-nodes.ts";
import type {
  ContinuousSpace,
  Field,
  Kind,
  Lattice,
  Layer,
  Parameter,
  SmallWorldSpace,
  SphereSpace,
} from "./schema.ts";
import type { AgentLayer } from "./schema.ts";

/** How a program writes one kind of declaration. */
export interface Recogniser {
  /** The methods of the model API the declaration is written with, by their TypeScript names. */
  readonly methods: readonly string[];
  /** Reads the declaration. */
  readonly read: (request: Request) => Reading;
  /** The place of the declaration in a program: they come in this order. */
  readonly section: number;
}

type Option = Range & { readonly key: string; readonly value: Expr };

const OPTION_NAMES = [
  "choices",
  "class",
  "colourBy",
  "colourRange",
  "heading",
  "initial",
  "max",
  "min",
  "palette",
  "scale",
  "sizeBy",
  "sizeRange",
  "unit",
];

export function positional(context: ParseContext, site: Site, count: number, what: string): Expr[] {
  const found = site.args
    .filter((argument) => argument.name === undefined)
    .map((argument) => argument.value);
  if (found.length < count) {
    return context.reject(
      site,
      what,
      `${what} needs ${String(count)} arguments before its options`,
    );
  }

  return found;
}

/** The options after the leading arguments of a declaration: an object in TypeScript, keyword arguments in Python. */
function options(context: ParseContext, site: Site, leading: number, what: string): Option[] {
  const rest = site.args.slice(leading);
  const found: Option[] = [];
  const add = (key: string | undefined, value: Expr, range: Range): void => {
    const canonical = OPTION_NAMES.find((name) => optionName(name, context.language) === key);
    if (key === undefined || canonical === undefined) {
      context.reject(
        range,
        `the option ${key ?? "of this form"}`,
        `${what} does not take the option ${key ?? "written this way"}; its options are named as the model API names them`,
      );
    }
    if (found.some((option) => option.key === canonical)) {
      context.reject(range, `the option ${key} twice`, `the option ${key} is given twice`);
    }
    found.push({ ...range, key: canonical, value });
  };
  if (context.language === "python") {
    for (const argument of rest) {
      if (argument.name === undefined) {
        context.reject(argument, "a positional option", `${what} takes its options by keyword`);
      }
      add(argument.name, argument.value, argument);
    }

    return found;
  }
  const [object, ...extra] = rest;
  if (object === undefined) {
    return found;
  }
  if (object.value.t !== "object" || extra.length > 0) {
    return context.reject(
      object,
      "an option of this form",
      `${what} takes its options as one object`,
    );
  }
  for (const entry of object.value.entries) {
    add(entry.key, entry.value, entry);
  }

  return found;
}

function required(
  context: ParseContext,
  found: readonly Option[],
  key: string,
  site: Range,
): Option {
  const value = found.find((candidate) => candidate.key === key);
  if (value === undefined) {
    return context.reject(
      site,
      `a declaration without ${spell(key, context.language)}`,
      `the declaration needs the option ${optionName(key, context.language)}`,
    );
  }

  return value;
}

function noOtherOptions(
  context: ParseContext,
  found: readonly Option[],
  allowed: readonly string[],
  what: string,
): void {
  for (const candidate of found) {
    if (!allowed.includes(candidate.key)) {
      context.reject(
        candidate,
        `the option ${optionName(candidate.key, context.language)}`,
        `${what} does not take the option ${optionName(candidate.key, context.language)}; its options are ${allowed.map((name) => optionName(name, context.language)).join(", ")}`,
      );
    }
  }
}

function numberOf(context: ParseContext, candidate: Option): number {
  return literalNumber(context, candidate.value);
}

function textOf(context: ParseContext, candidate: Option): string {
  return stringOf(
    context,
    candidate.value,
    `the option ${optionName(candidate.key, context.language)}`,
  );
}

export function sequence(context: ParseContext, node: Expr, what: string): readonly Expr[] {
  if (node.t !== "list" && node.t !== "tuple") {
    return context.reject(
      node,
      `${describe(context, node)} where ${what} is expected`,
      `${what} is written in brackets`,
    );
  }

  return node.items;
}

function rangeOf(context: ParseContext, node: Expr, what: string): [number, number] {
  const [low, high, ...rest] = sequence(context, node, what);
  if (low === undefined || high === undefined || rest.length > 0) {
    return context.reject(node, `${what} of this form`, `${what} has a low end and a high end`);
  }

  return [literalNumber(context, low), literalNumber(context, high)];
}

function choiceValue(context: ParseContext, node: Expr): number | string {
  return node.t === "string" ? node.value : literalNumber(context, node);
}

export function parameter(request: Request): Reading {
  const { context, program, site } = request;
  modelCall(context, site, "a parameter");
  const [id] = positional(context, site, 1, "a parameter");
  const name = stringOf(context, id ?? site.call, "a parameter's name");
  const variable = bound(context, site, name);
  const found = options(context, site, 1, `a parameter`);
  const method = unspell(site.callee.method, context.language);
  const node = ((): Parameter => {
    if (method === "choice") {
      noOtherOptions(context, found, ["initial", "choices"], "a choice");
      const choices = sequence(
        context,
        required(context, found, "choices", site).value,
        "the choices",
      ).map((choice) => choiceValue(context, choice));

      return {
        choices,
        def: choiceValue(context, required(context, found, "initial", site).value),
        id: name,
        t: "choice",
      };
    }
    const common = {
      def: numberOf(context, required(context, found, "initial", site)),
      id: name,
      max: numberOf(context, required(context, found, "max", site)),
      min: numberOf(context, required(context, found, "min", site)),
    };
    const unit = found.find((candidate) => candidate.key === "unit");
    const unitPart = unit === undefined ? {} : { unit: textOf(context, unit) };
    if (method === "integer") {
      noOtherOptions(context, found, ["initial", "min", "max", "unit"], "an integer");

      return { ...common, ...unitPart, t: "int" };
    }
    noOtherOptions(context, found, ["initial", "min", "max", "scale", "unit"], "a real");
    const scale = found.find((candidate) => candidate.key === "scale");
    const scaleText = scale === undefined ? undefined : textOf(context, scale);
    if (scaleText !== undefined && scaleText !== "linear" && scaleText !== "log") {
      return context.reject(scale ?? site, `the scale ${scaleText}`, "a scale is linear or log");
    }

    return {
      ...common,
      ...(scaleText === undefined ? {} : { scale: scaleText }),
      ...unitPart,
      t: "real",
    };
  })();
  context.parameterVariables.set(variable, name);

  return {
    commit: (trivia) => {
      program.params.push(withTrivia(node, trivia));
    },
    end: site.to,
    head: site.to,
  };
}

/** What a number is called in a refusal, the parameter it may name and the number it may be. */
interface SizeWording {
  readonly noun: string;
  readonly numberKind: string;
  readonly parameterKind: string;
}

const SIZE_WORDING: SizeWording = {
  noun: "size",
  numberKind: "a whole number",
  parameterKind: "an integer parameter",
};
const LENGTH_WORDING: SizeWording = {
  noun: "length",
  numberKind: "a positive number",
  parameterKind: "a numeric parameter",
};
const RANGE_END_WORDING: SizeWording = {
  noun: "range end",
  numberKind: "a number",
  parameterKind: "a numeric parameter",
};

/**
 * Reads the size of an axis, or any count of a space: a number, a parameter or a function of no arguments over the parameters.
 * @param context - The parse.
 * @param node - The size.
 * @param at - Its path in the document.
 * @param wording - How a refusal names the number.
 * @returns The size.
 * @throws Rejection when it is none of those.
 */
export function sizeOf(
  context: ParseContext,
  node: Expr,
  at: readonly (number | string)[],
  wording: SizeWording = SIZE_WORDING,
): Expression {
  if (node.t === "function") {
    if (node.params.length > 0 || node.result === undefined) {
      return context.reject(
        node,
        `a ${wording.noun} of this form`,
        context.language === "python"
          ? `a computed ${wording.noun} is lambda: followed by an expression of the parameters`
          : `a computed ${wording.noun} is () => followed by an expression of the parameters`,
      );
    }

    return expression(context, node.result, at);
  }
  context.span(node, at);
  if (node.t === "name") {
    const found = context.parameterVariables.get(node.name);
    if (found === undefined) {
      return context.reject(
        node,
        `the ${wording.noun} ${node.name}`,
        `${node.name} is not a declared parameter; a ${wording.noun} is ${wording.numberKind}, ${wording.parameterKind} or a function of the parameters`,
      );
    }

    return { k: "param", name: found };
  }

  return literalNumber(context, node);
}

export function space(request: Request): Reading {
  const { context, path, site, tier } = request;
  tierCall(context, site, "the space");
  unbound(context, site);
  const method = unspell(site.callee.method, context.language);
  if (method === "smallWorld") {
    return smallWorld(request);
  }

  if (method === "sphere") {
    return sphere(request);
  }
  if (method === "continuous") {
    return continuous(request);
  }
  const given = site.args.map((argument) => argument.value);
  const chosen = method === "space" ? given.shift() : undefined;
  const [sizes, neighbourhood, ...rest] = given;
  if (
    (method === "space" && chosen === undefined) ||
    sizes === undefined ||
    neighbourhood === undefined ||
    rest.length > 0
  ) {
    return context.reject(
      site,
      "a space of this form",
      method === "space"
        ? "a space whose edge a parameter chooses takes a function that says whether it wraps, the size of each axis in brackets and a neighbourhood"
        : "a space takes the size of each axis in brackets and a neighbourhood",
    );
  }
  const edge: Lattice["edge"] =
    chosen === undefined
      ? method === "torus"
        ? "torus"
        : "bounded"
      : chosenEdge(context, chosen, [...path, "edge"]);
  const readSize = (node: Expr, at: readonly (number | string)[]): Expression =>
    sizeOf(context, node, at);
  const sized = sequence(context, sizes, "the sizes");
  const [first, ...others] = sized.map((size, index) => readSize(size, [...path, "sizes", index]));
  if (first === undefined) {
    return context.reject(sizes, "a space with no axes", "a space has at least one axis");
  }
  let nbr: Lattice["nbr"];
  if (neighbourhood.t === "name") {
    context.span(neighbourhood, [...path, "nbr"]);
    const found = context.parameterVariables.get(neighbourhood.name);
    if (found === undefined) {
      return context.reject(
        neighbourhood,
        `the neighbourhood ${neighbourhood.name}`,
        `${neighbourhood.name} is not a declared parameter`,
      );
    }
    nbr = { k: "param", name: found };
  } else {
    const named = stringOf(context, neighbourhood, "the neighbourhood");
    if (named !== "moore" && named !== "von-neumann") {
      return context.reject(
        neighbourhood,
        `the neighbourhood ${named}`,
        "a neighbourhood is moore or von-neumann",
      );
    }
    nbr = named;
  }
  const node: Lattice = { edge, nbr, sizes: [first, ...others] };

  return {
    commit: (trivia) => {
      tier.space = withTrivia(node, trivia);
    },
    end: site.to,
    head: site.to,
  };
}

/**
 * Reads an edge a choice parameter chooses: a function of no arguments that tests the parameter, giving true for a wrapped edge.
 * @param context - The parse.
 * @param chosen - The function.
 * @param at - The edge's path.
 * @returns The test.
 * @throws Rejection when it is not of that form.
 */
function chosenEdge(context: ParseContext, chosen: Expr, at: DocumentPath): Lattice["edge"] {
  const test = chosen.t === "function" && chosen.params.length === 0 ? chosen.result : undefined;
  if (test === undefined) {
    return context.reject(
      chosen,
      "an edge of this form",
      context.language === "python"
        ? 'the edge is lambda: followed by a test of a choice parameter, as in lambda: boundary.value == "periodic"'
        : 'the edge is () => followed by a test of a choice parameter, as in () => boundary.value === "periodic"',
    );
  }
  const read = expression(context, test, at);
  if (typeof read === "number" || read.k !== "choice") {
    return context.reject(
      chosen,
      "an edge of this form",
      "the edge is a test that a choice parameter has a chosen text",
    );
  }

  return read;
}

/**
 * Reads a continuous space: `continuous(dimensions, extent, bin)`, every axis wrapped, with a fourth argument (`wrapped=` in Python) of false for open axes or a function that tests a choice parameter.
 * @param request - The declaration.
 * @returns The space.
 * @throws Rejection when it is not of that form.
 */
function continuous(request: Request): Reading {
  const { context, path, site, tier } = request;
  // The call's own arguments, since a function the site reads as its callback is the edge or a computed size here.
  const [dimensions, extent, bin, wrapped, ...rest] = site.call.args;
  const python = context.language === "python";
  const sizesPositional = [dimensions, extent, bin].every(
    (argument) => argument !== undefined && argument.name === undefined,
  );
  const wrappedWritten =
    wrapped === undefined || (python ? wrapped.name === "wrapped" : wrapped.name === undefined);
  if (
    dimensions === undefined ||
    extent === undefined ||
    bin === undefined ||
    !sizesPositional ||
    !wrappedWritten ||
    rest.length > 0
  ) {
    return context.reject(
      site,
      "a continuous space of this form",
      python
        ? "a continuous space takes its dimensions, extent and bin, then wrapped=False for open axes or wrapped= a function that tests a choice parameter"
        : "a continuous space takes its dimensions, extent and bin, then false for open axes or a function that tests a choice parameter",
    );
  }
  const edgeOf = (given: Expr): ContinuousSpace["edge"] => {
    if (given.t === "boolean") {
      return given.value ? "torus" : "bounded";
    }

    return chosenEdge(context, given, [...path, "edge"]);
  };
  const node: ContinuousSpace = {
    bin: sizeOf(context, bin.value, [...path, "bin"], LENGTH_WORDING),
    dimensions: sizeOf(context, dimensions.value, [...path, "dimensions"]),
    edge: wrapped === undefined ? "torus" : edgeOf(wrapped.value),
    extent: sizeOf(context, extent.value, [...path, "extent"], LENGTH_WORDING),
    shape: "continuous",
  };

  return {
    commit: (trivia) => {
      tier.space = withTrivia(node, trivia);
    },
    end: site.to,
    head: site.to,
  };
}

/**
 * Reads a geodesic sphere space: `sphere(frequency)`.
 * @param request - The declaration.
 * @returns The space.
 * @throws Rejection when it is not of that form.
 */
function sphere(request: Request): Reading {
  const { context, path, site, tier } = request;
  const [given, ...rest] = site.args.map((argument) => argument.value);
  const { callback } = site;
  // A computed frequency is the one function argument, which the site reads as the call's callback.
  const computed =
    given === undefined && callback?.params.length === 0 ? callback.result : undefined;
  const frequency = given ?? computed;
  if (frequency === undefined || rest.length > 0) {
    return context.reject(
      site,
      "a sphere of this form",
      "a geodesic sphere takes its frequency alone",
    );
  }
  const at = [...path, "frequency"];
  const node: SphereSpace = {
    frequency:
      given === undefined ? expression(context, frequency, at) : sizeOf(context, given, at),
    shape: "sphere",
  };

  return {
    commit: (trivia) => {
      tier.space = withTrivia(node, trivia);
    },
    end: site.to,
    head: site.to,
  };
}

/**
 * Reads a small-world network space: `smallWorld(nodes, reach, rewiring, salt)`.
 * @param request - The declaration.
 * @returns The space.
 * @throws Rejection when it is not of that form.
 */
function smallWorld(request: Request): Reading {
  const { context, path, site, tier } = request;
  const [nodes, reach, rewiring, salt, ...rest] = site.args.map((argument) => argument.value);
  if (
    nodes === undefined ||
    reach === undefined ||
    rewiring === undefined ||
    salt === undefined ||
    rest.length > 0
  ) {
    return context.reject(
      site,
      "a network of this form",
      "a small-world network takes its nodes, its reach, its rewiring and its salt",
    );
  }
  const node: SmallWorldSpace = {
    nodes: sizeOf(context, nodes, [...path, "nodes"]),
    reach: sizeOf(context, reach, [...path, "reach"]),
    rewiring: sizeOf(context, rewiring, [...path, "rewiring"]),
    salt: saltOf(context, salt),
    shape: "smallWorld",
  };

  return {
    commit: (trivia) => {
      tier.space = withTrivia(node, trivia);
    },
    end: site.to,
    head: site.to,
  };
}

/** The kind a field is declared in, and where the field is in the document. */
interface FieldSite {
  readonly kind: string;
  readonly path: DocumentPath;
}

/**
 * Reads a generated field: `generated(chunk, (me) => value)` in TypeScript and `generated(chunk, lambda me: value)` in Python.
 * @param context - The parse.
 * @param id - The field's name.
 * @param value - The call.
 * @param site - The kind and the field's path.
 * @returns The field.
 * @throws Rejection when it is not of that form.
 */
function generatedField(
  context: ParseContext,
  id: string,
  value: Expr & { readonly t: "call" },
  site: FieldSite,
): Field {
  const [chunk, callback, exponent, ...rest] = value.args;
  const function_ = callback?.value;
  if (
    chunk === undefined ||
    chunk.name !== undefined ||
    callback === undefined ||
    callback.name !== undefined ||
    exponent?.name !== undefined ||
    rest.length > 0 ||
    function_?.t !== "function" ||
    function_.result === undefined ||
    function_.params.length !== 1 ||
    function_.params[0] !== "me"
  ) {
    return context.reject(
      value,
      `the generated field ${id}`,
      context.language === "python"
        ? "a generated field is generated(chunk, lambda me: value), a lambda of one expression of the patch me, with the exponent of a conserved field's quantum after it"
        : "a generated field is generated(chunk, (me) => value), an arrow function of one expression of the patch me, with the exponent of a conserved field's quantum after it",
    );
  }
  const { result } = function_;
  let e: Expression = 0;
  context.kinds.visiting(site.kind, () => {
    e = expression(context, result, [...site.path, "e"]);
  });

  return {
    chunk: literalNumber(context, chunk.value),
    e,
    ...(exponent === undefined ? {} : { exp: literalNumber(context, exponent.value) }),
    id,
    t: "generated",
  };
}

function fieldOf(context: ParseContext, id: string, value: Expr, site: FieldSite): Field {
  const reject = (): never =>
    context.reject(
      value,
      `the field ${id}`,
      `a field is declared as u8(initial), i32(initial), f64(initial), conserved(initial, exponent) or generated(chunk, value)`,
    );
  if (value.t !== "call" || value.callee.t !== "name") {
    return reject();
  }
  const member = context.member(value.callee.name);
  if (member !== undefined && !context.imported.has(member)) {
    return context.reject(
      value.callee,
      `${value.callee.name} without an import`,
      `${value.callee.name} is a function of the model API; import it before using it`,
    );
  }
  if (member === undefined) {
    return reject();
  }
  if (member === "generated") {
    return generatedField(context, id, value, site);
  }
  const numbers = value.args.map((argument) =>
    argument.name === undefined ? literalNumber(context, argument.value) : Number.NaN,
  );
  const [init, exp, ...rest] = numbers;
  if (init === undefined || rest.length > 0) {
    return reject();
  }
  if ((member === "u8" || member === "i32" || member === "f64") && exp === undefined) {
    return { id, init, t: member };
  }
  if (member === "conserved" && exp !== undefined) {
    return { exp, id, init, t: "conserved" };
  }

  return reject();
}

export function kind(request: Request): Reading {
  const { context, path, site, tier } = request;
  tierCall(context, site, "a kind");
  const [idNode] = positional(context, site, 1, "a kind");
  const id = stringOf(context, idNode ?? site.call, "a kind's name");
  const variable = bound(context, site, id);
  const patch = unspell(site.callee.method, context.language) === "patches";
  const entries: readonly (Range & {
    readonly after: number;
    readonly key: string | undefined;
    readonly value: Expr;
  })[] =
    context.language === "python"
      ? site.args.slice(1).map((argument) => ({ ...argument, key: argument.name }))
      : (() => {
          const [, object, ...extra] = site.args;
          if (object === undefined) {
            return [];
          }
          if (object.value.t !== "object" || extra.length > 0) {
            return context.reject(
              object,
              "fields of this form",
              "the fields of a kind are written as one object, { name: u8(0) }",
            );
          }

          return object.value.entries;
        })();
  const open = site.call.args[0];
  const opener = context.text.indexOf("(", site.call.callee.to) + 1;
  const multiline =
    entries.length > 0 && context.layout.lineOf(opener) !== context.layout.lineOf(site.call.to);
  const brace = (site.call.args[1]?.value.from ?? opener) + 1;
  let cursor = context.language === "python" ? (open?.after ?? opener) : brace;
  const fields: Field[] = [];
  for (const entry of entries) {
    const { key } = entry;
    if (key === undefined || RESERVED_FIELD_NAMES.includes(key)) {
      return context.reject(
        entry,
        `the field name ${entry.key ?? "of this form"}`,
        entry.key === undefined
          ? "a field is named with a name or a string"
          : `${entry.key} is a member of a mote and cannot name a field`,
      );
    }
    const at = [...path, "fields", fields.length];
    const field = fieldOf(context, key, entry.value, { kind: id, path: at });
    const lead = context.layout.leading(cursor, entry, "merged", true);
    const trailing = context.layout.trailing(entry.after);
    const trivia = triviaOf(context, at, { above: lead.above, blank: lead.blank, trailing });
    fields.push(trivia === undefined ? field : { ...field, trivia });
    cursor = entry.after;
  }
  const spanned = fields.some((field) => field.trivia !== undefined);
  entries.forEach((entry, index) => {
    context.span({ from: entry.from, to: spanned ? entry.after : entry.to }, [
      ...path,
      "fields",
      index,
    ]);
  });
  const node: Kind = { fields, id, patch };
  context.kindVariables.set(variable, id);
  context.kindsById.set(id, node);

  return {
    commit: (trivia) => {
      tier.kinds.push(withTrivia(node, trivia));
    },
    end: site.to,
    head: multiline ? (context.language === "python" ? opener : brace) : site.to,
  };
}

function layerBounds(
  context: ParseContext,
  node: Expr,
  at: readonly (number | string)[],
): [Expression, Expression] {
  const [low, high, ...rest] = sequence(context, node, "a layer's range");
  if (low === undefined || high === undefined || rest.length > 0) {
    return context.reject(
      node,
      "a layer's range of this form",
      "a layer's range has a low end and a high end, each a number, a parameter or a function of the parameters",
    );
  }

  return [
    sizeOf(context, low, [...at, 0], RANGE_END_WORDING),
    sizeOf(context, high, [...at, 1], RANGE_END_WORDING),
  ];
}

export function layer(request: Request): Reading {
  const { context, path, program, site } = request;
  modelCall(context, site, "a layer");
  unbound(context, site);
  const [reference, label, palette, bounds, ...rest] = site.args.map((argument) => argument.value);
  if (reference === undefined || label === undefined || palette === undefined || rest.length > 0) {
    return context.reject(
      site,
      "a layer of this form",
      "a layer takes a field reference, a label, a palette and, optionally, a range",
    );
  }
  if (reference.t !== "member") {
    return context.reject(
      reference,
      "a layer of something that is not a field",
      "a layer shows a field, written kind.field",
    );
  }
  const node: Layer = {
    field: reference.property,
    kind: kindNamed(context, reference.object),
    label: stringOf(context, label, "a layer's label"),
    palette: ((): Layer["palette"] => {
      const named = stringOf(context, palette, "a layer's palette");
      const found = PALETTES.find((candidate) => candidate === named);
      if (found === undefined) {
        return context.reject(
          palette,
          `the palette ${named}`,
          `a palette is one of ${PALETTES.join(", ")}`,
        );
      }

      return found;
    })(),
    range: bounds === undefined ? "auto" : layerBounds(context, bounds, [...path, "range"]),
  };

  return {
    commit: (trivia) => {
      program.layers.push(withTrivia(node, trivia));
    },
    end: site.to,
    head: site.to,
  };
}

export function agentLayer(request: Request): Reading {
  const { context, program, site } = request;
  modelCall(context, site, "an agent layer");
  unbound(context, site);
  const [kindNode, label] = positional(context, site, 2, "an agent layer");
  const found = options(context, site, 2, "an agent layer");
  noOtherOptions(
    context,
    found,
    ["class", "colourBy", "palette", "colourRange", "sizeBy", "sizeRange", "heading"],
    "an agent layer",
  );
  const by = found.find((candidate) => candidate.key === "colourBy");
  const klass = found.find((candidate) => candidate.key === "class");
  const palette = found.find((candidate) => candidate.key === "palette");
  const colourRange = found.find((candidate) => candidate.key === "colourRange");
  const sizeBy = found.find((candidate) => candidate.key === "sizeBy");
  const sizeRange = found.find((candidate) => candidate.key === "sizeRange");
  const heading = found.find((candidate) => candidate.key === "heading");
  if ((klass === undefined) === (by === undefined) || (klass === undefined && by === undefined)) {
    return context.reject(
      site,
      "an agent layer with no single colour",
      "an agent layer is coloured by a class or by a field, not both and not neither",
    );
  }
  if (sizeRange !== undefined && sizeBy === undefined) {
    return context.reject(
      sizeRange,
      "a size range without a size field",
      "a size range goes with sizeBy",
    );
  }
  const paletteName = ((): Layer["palette"] | undefined => {
    if (palette === undefined) {
      return undefined;
    }
    const named = textOf(context, palette);

    return (
      PALETTES.find((candidate) => candidate === named) ??
      context.reject(palette, `the palette ${named}`, `a palette is one of ${PALETTES.join(", ")}`)
    );
  })();
  const colour: AgentLayer["colour"] =
    klass !== undefined
      ? { by: "class", class: numberOf(context, klass) }
      : {
          by: "field",
          field: by === undefined ? "" : textOf(context, by),
          palette:
            paletteName ??
            context.reject(
              site,
              "a field colour without a palette",
              "colouring by a field takes a palette",
            ),
          range:
            colourRange === undefined
              ? "auto"
              : rangeOf(context, colourRange.value, "the colour range"),
        };
  const node: AgentLayer = {
    colour,
    kind: kindNamed(context, kindNode ?? site.call),
    label: stringOf(context, label ?? site.call, "an agent layer's label"),
    ...(heading === undefined
      ? {}
      : {
          heading: sequence(context, heading.value, "the heading").map((item) =>
            stringOf(context, item, "a heading field"),
          ),
        }),
    ...(sizeBy === undefined
      ? {}
      : {
          size: {
            field: textOf(context, sizeBy),
            range:
              sizeRange === undefined
                ? "auto"
                : rangeOf(context, sizeRange.value, "the size range"),
          },
        }),
  };

  return {
    commit: (trivia) => {
      program.agentLayers.push(withTrivia(node, trivia));
    },
    end: site.to,
    head: site.to,
  };
}
