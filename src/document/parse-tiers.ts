import { callbackBody } from "./parse-callbacks.ts";
import { positional, sequence, sizeOf } from "./parse-declarations.ts";
import { literalNumber } from "./parse-literals.ts";
import { TierProgram, bound, modelCall, stringOf, unbound, withTrivia } from "./parse-site.ts";
import { unspell } from "./print-api.ts";
import { BODY_KINDS } from "./schema.ts";
import type { DocumentPath } from "./diagnostics.ts";
import type { ParseContext } from "./parse-context.ts";
import type { Reading, Request } from "./parse-site.ts";
import type { Expr } from "./parse-syntax.ts";
import type { Coupling, RingSystemSpace, TopopolisSpace } from "./schema.ts";

// The declarations of a program of tiers: the tiers, the spaces of a topopolis and of the star system of its ring, and the couplings with their hooks.

/**
 * Reads a topopolis space: `topopolis(segments, axial, circumferential, shells)`, each a size.
 * @param request - The declaration.
 * @returns The space.
 * @throws Rejection when it is not of that form.
 */
export function topopolis(request: Request): Reading {
  const { context, path, site, tier } = request;
  const given = site.args.map((argument) => argument.value);
  const axes = ["segments", "axial", "circ", "shells"] as const;
  if (given.length !== axes.length || site.args.some((argument) => argument.name !== undefined)) {
    return context.reject(
      site,
      "a topopolis of this form",
      "a topopolis takes its segments and the axial, circumferential and radial cells of a segment, each a size",
    );
  }
  const [segments, axial, circ, shells] = axes.map((axis, index) => {
    const node = given[index];
    if (node === undefined) {
      throw new Error("a topopolis has each size once its arity is checked");
    }

    return sizeOf(context, node, [...path, axis]);
  });
  if (segments === undefined || axial === undefined || circ === undefined || shells === undefined) {
    throw new Error("a topopolis has each size once its arity is checked");
  }
  const node: TopopolisSpace = { axial, circ, segments, shape: "topopolis", shells };

  return {
    commit: (trivia) => {
      tier.space = withTrivia(node, trivia);
    },
    end: site.to,
    head: site.to,
  };
}

/** The keys of a body of a ring system, in the order a program writes them. */
const BODY_KEYS = ["name", "kind", "au", "angle", "speed"] as const;

/**
 * The entries of a record a program writes: an object in TypeScript, a dictionary in Python, both read as an object.
 * @param context - The parse.
 * @param node - The record.
 * @param what - What it is, for the message.
 * @returns Its keys and values in order.
 */
function recordOf(
  context: ParseContext,
  node: Expr,
  what: string,
): readonly { readonly key: string | undefined; readonly value: Expr }[] {
  if (node.t !== "object") {
    return context.reject(
      node,
      `${what} of this form`,
      `${what} is written as a record of its members`,
    );
  }

  return node.entries.map((entry) => ({ key: entry.key, value: entry.value }));
}

/**
 * Reads the star system of a ring: `ringSystem({ star, bodies, ring, sectors, spin })` in TypeScript and keyword arguments in Python, the bodies a list of records of a name, a kind, a distance, an angle and a speed.
 * @param request - The declaration.
 * @returns The space.
 * @throws Rejection when it is not of that form.
 */
export function ringSystem(request: Request): Reading {
  const { context, site, tier } = request;
  const keys = ["star", "bodies", "ring", "sectors", "spin"] as const;
  const [object] = site.args;
  const entries =
    context.language === "python"
      ? site.args.map((argument) => ({ key: argument.name, value: argument.value }))
      : object !== undefined && site.args.length === 1
        ? recordOf(context, object.value, "a ring system")
        : [];
  if (
    entries.length !== keys.length ||
    !entries.every((entry, index) => entry.key === keys[index])
  ) {
    return context.reject(
      site,
      "a ring system of this form",
      `a ring system takes its ${keys.join(", ")}, in that order, ${context.language === "python" ? "as keyword arguments" : "as one object"}`,
    );
  }
  const value = (key: (typeof keys)[number]): Expr => {
    const entry = entries[keys.indexOf(key)];
    if (entry === undefined) {
      throw new Error("a ring system has each member once they are checked");
    }

    return entry.value;
  };
  const ringNode = value("ring");
  const ring = ringNode.t === "name" ? context.tierNamed(ringNode.name) : undefined;
  if (ring === undefined) {
    return context.reject(ringNode, "a ring of this form", "the ring is a tier's variable");
  }
  const bodies = sequence(context, value("bodies"), "the bodies").map((body) => {
    const members = recordOf(context, body, "a body");
    if (
      !members.every((member, index) => member.key === BODY_KEYS[index]) ||
      members.length !== BODY_KEYS.length
    ) {
      return context.reject(
        body,
        "a body of this form",
        `a body is a record of its ${BODY_KEYS.join(", ")}`,
      );
    }
    const [name, kindNode, au, angle, speed] = members.map((member) => member.value);
    if (
      name === undefined ||
      kindNode === undefined ||
      au === undefined ||
      angle === undefined ||
      speed === undefined
    ) {
      throw new Error("a body has each member once they are checked");
    }
    const bodyKind = stringOf(context, kindNode, "a body's kind");
    const known = BODY_KINDS.find((candidate) => candidate === bodyKind);
    if (known === undefined) {
      return context.reject(
        kindNode,
        `the body kind ${bodyKind}`,
        `a body is one of ${BODY_KINDS.join(", ")}`,
      );
    }

    return {
      angle: literalNumber(context, angle),
      au: literalNumber(context, au),
      kind: known,
      name: stringOf(context, name, "a body's name"),
      speed: literalNumber(context, speed),
    };
  });
  const node: RingSystemSpace = {
    bodies,
    ring,
    sectors: literalNumber(context, value("sectors")),
    shape: "ringSystem",
    spin: literalNumber(context, value("spin")),
    star: stringOf(context, value("star"), "the star's name"),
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
 * Reads a tier: `const name = model.tier("name")`, which names the model's first tier and then each tier after it.
 * @param request - The declaration.
 * @returns The tier.
 * @throws Rejection when it is not of that form.
 */
export function tierDeclaration(request: Request): Reading {
  const { context, program, site } = request;
  modelCall(context, site, "a tier");
  const [idNode, ...rest] = positional(context, site, 1, "a tier");
  if (idNode === undefined || rest.length > 0) {
    return context.reject(site, "a tier of this form", "a tier takes its name");
  }
  const id = stringOf(context, idNode, "a tier's name");
  const variable = bound(context, site, id);
  const index = program.tierNames.length;
  context.tierVariables.set(variable, index);
  context.tierIds.set(variable, id);

  return {
    commit: (trivia) => {
      program.tierNames.push({ id, trivia });
      if (index > 0) {
        program.tiers.push(new TierProgram());
      }
    },
    end: site.to,
    head: site.to,
  };
}

/**
 * Reads a coupling, `model.coupling(name, { parent, child, period, ledgers })` with keyword arguments in Python, or one of its hooks, `model.down(name, () => ...)` and `model.up(name, () => ...)` with a decorated function in Python.
 * @param request - The declaration.
 * @returns The coupling, or its hook.
 * @throws Rejection when it is not of that form.
 */
export function coupling(request: Request): Reading {
  const { context, path, program, site } = request;
  modelCall(context, site, "a coupling");
  unbound(context, site);
  const method = unspell(site.callee.method, context.language);
  const [nameNode] = site.args;
  if (nameNode === undefined || nameNode.name !== undefined) {
    return context.reject(
      site,
      "a coupling of this form",
      "a coupling and its hooks take the coupling's name first",
    );
  }
  const name = stringOf(context, nameNode.value, "a coupling's name");
  if (method === "down" || method === "up") {
    const found = program.couplings.findIndex((candidate) => candidate.name === name);
    const declared = program.couplings[found];
    if (declared === undefined || declared[method].length > 0 || site.args.length !== 1) {
      return context.reject(
        site,
        `a ${method} hook of this form`,
        `a ${method} hook follows its coupling's declaration, once, and takes the coupling's name and a function`,
      );
    }
    const read = callbackBody(
      { ...request, path: ["couplings", found] },
      { params: [], visiting: undefined, what: `the ${method} hook`, member: method },
    );

    return {
      commit: () => {
        program.couplings[found] = { ...declared, [method]: read.body };
      },
      end: read.end,
      head: read.head,
    };
  }
  const keys = ["parent", "child", "period", "ledgers"] as const;
  const rest = site.args.slice(1);
  const [object] = rest;
  const entries =
    context.language === "python"
      ? rest.map((argument) => ({ key: argument.name, value: argument.value }))
      : object !== undefined && rest.length === 1
        ? recordOf(context, object.value, "a coupling")
        : [];
  if (
    entries.length !== keys.length ||
    !entries.every((entry, index) => entry.key === keys[index])
  ) {
    return context.reject(
      site,
      "a coupling of this form",
      `a coupling takes its name and its ${keys.join(", ")}, in that order, ${context.language === "python" ? "as keyword arguments" : "as one object"}`,
    );
  }
  const value = (key: (typeof keys)[number]): Expr => {
    const entry = entries[keys.indexOf(key)];
    if (entry === undefined) {
      throw new Error("a coupling has each member once they are checked");
    }

    return entry.value;
  };
  const tierOf = (key: "child" | "parent"): string => {
    const node = value(key);
    const found = node.t === "name" ? context.tierNamed(node.name) : undefined;
    if (found === undefined) {
      return context.reject(node, `a ${key} of this form`, `the ${key} is a tier's variable`);
    }

    return found;
  };
  const ledgers = sequence(context, value("ledgers"), "the ledgers").map((pair, index) => {
    const [from, to, ...more] = sequence(context, pair, "a ledger");
    if (from === undefined || to === undefined || more.length > 0) {
      return context.reject(
        pair,
        "a ledger of this form",
        "a ledger is a pair of fields, the parent's and the child's",
      );
    }
    const at = [...path, "ledgers", index];

    return {
      from: fieldReference(context, from, [...at, "from"]),
      to: fieldReference(context, to, [...at, "to"]),
    };
  });
  const node: Coupling = {
    child: tierOf("child"),
    down: [],
    every: literalNumber(context, value("period")),
    ledgers,
    name,
    parent: tierOf("parent"),
    up: [],
  };

  return {
    commit: (trivia) => {
      program.couplings.push(withTrivia(node, trivia));
    },
    end: site.to,
    head: site.to,
  };
}

/**
 * Reads a reference to a field, `kind.field`.
 * @param context - The parse.
 * @param node - The reference.
 * @param path - Its path.
 * @returns The kind and the field.
 * @throws Rejection when it is not a declared kind's member.
 */
function fieldReference(
  context: ParseContext,
  node: Expr,
  path: DocumentPath,
): { readonly field: string; readonly kind: string } {
  if (node.t !== "member" || node.object.t !== "name") {
    return context.reject(node, "a field of this form", "a field is written as kind.field");
  }
  const named = context.kindVariables.get(node.object.name);
  if (named === undefined) {
    return context.reject(
      node.object,
      `the kind ${node.object.name}`,
      `${node.object.name} is not a declared kind`,
    );
  }
  context.span(node, path);

  return { field: node.property, kind: named };
}
