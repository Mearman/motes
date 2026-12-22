import { expression } from "./parse-expressions.ts";
import { LENGTH_WORDING, sequence, sizeOf } from "./parse-declarations.ts";
import { stringOf, tierCall, unbound, withTrivia } from "./parse-site.ts";
import { saltOf } from "./parse-callbacks.ts";
import { unspell } from "./print-api.ts";
import type { DocumentPath } from "./diagnostics.ts";
import type { ParseContext } from "./parse-context.ts";
import type { Reading, Request } from "./parse-site.ts";
import type { Expr } from "./parse-syntax.ts";
import type { Expression } from "./schema-nodes.ts";
import type { ContinuousSpace, HexSpace, Lattice, SmallWorldSpace, SphereSpace } from "./schema.ts";

// The spaces of a world that the model API declares with one call each: a cubic lattice, a continuous space, a hexagonal lattice, a geodesic sphere and a small-world network.

/**
 * Reads the space of a tier: a cubic lattice (`torus`, `bounded` or `space`), or one of the other spaces the call names.
 * @param request - The declaration.
 * @returns The space.
 * @throws Rejection when it is not of a form the model API writes.
 */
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
  if (method === "hex") {
    return hex(request);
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
 * The edge of a space whose axes all wrap or none does: `true` or `false` written out, or a function that tests a choice parameter.
 * @param context - The parse.
 * @param given - The argument.
 * @param at - The edge's path.
 * @returns The edge.
 * @throws Rejection when it is neither.
 */
function edgeOf(context: ParseContext, given: Expr, at: DocumentPath): ContinuousSpace["edge"] {
  if (given.t === "boolean") {
    return given.value ? "torus" : "bounded";
  }

  return chosenEdge(context, given, at);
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
  const node: ContinuousSpace = {
    bin: sizeOf(context, bin.value, [...path, "bin"], LENGTH_WORDING),
    dimensions: sizeOf(context, dimensions.value, [...path, "dimensions"]),
    edge: wrapped === undefined ? "torus" : edgeOf(context, wrapped.value, [...path, "edge"]),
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
 * Reads a hexagonal lattice space: `hex(columns, rows)`, both axes wrapped, with a third argument (`wrapped=` in Python) of false for open axes or a function that tests a choice parameter.
 * @param request - The declaration.
 * @returns The space.
 * @throws Rejection when it is not of that form.
 */
function hex(request: Request): Reading {
  const { context, path, site, tier } = request;
  // The call's own arguments, since a function the site reads as its callback is the edge or a computed size here.
  const [columns, rows, wrapped, ...rest] = site.call.args;
  const python = context.language === "python";
  const sizesPositional = [columns, rows].every(
    (argument) => argument !== undefined && argument.name === undefined,
  );
  const wrappedWritten =
    wrapped === undefined || (python ? wrapped.name === "wrapped" : wrapped.name === undefined);
  if (
    columns === undefined ||
    rows === undefined ||
    !sizesPositional ||
    !wrappedWritten ||
    rest.length > 0
  ) {
    return context.reject(
      site,
      "a hexagonal lattice of this form",
      python
        ? "a hexagonal lattice takes its columns and rows, then wrapped=False for open axes or wrapped= a function that tests a choice parameter"
        : "a hexagonal lattice takes its columns and rows, then false for open axes or a function that tests a choice parameter",
    );
  }
  const node: HexSpace = {
    columns: sizeOf(context, columns.value, [...path, "columns"]),
    edge: wrapped === undefined ? "torus" : edgeOf(context, wrapped.value, [...path, "edge"]),
    rows: sizeOf(context, rows.value, [...path, "rows"]),
    shape: "hex",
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
