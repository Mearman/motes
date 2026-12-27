import { metric, rule, setup } from "./parse-callbacks.ts";
import { agentLayer, constant, kind, layer, parameter } from "./parse-declarations.ts";
import { projection } from "./parse-projection.ts";
import { space } from "./parse-spaces.ts";
import { routine } from "./parse-routines.ts";
import { coupling, ringSystem, tierDeclaration, topopolis } from "./parse-tiers.ts";
import { unspell } from "./print-api.ts";
import type { Recogniser } from "./parse-declarations.ts";
import type { Reading, Request } from "./parse-site.ts";
import type { DeclarationKind } from "./schema.ts";

/** The place of each kind of declaration in a program: they come in this order. */
const SECTIONS = {
  agentLayer: 12,
  constant: 2,
  coupling: 9,
  kind: 5,
  layer: 11,
  metric: 10,
  model: 0,
  parameter: 1,
  projection: 13,
  routine: 6,
  rule: 8,
  setup: 7,
  space: 4,
  tier: 3,
} as const;

/**
 * How a program writes each kind of declaration, one entry per kind the schema defines besides the field, which is written inside its kind: the methods of the model API that declare it and its place in the program.
 */
export const DECLARATION_RECOGNISERS: Readonly<
  Record<Exclude<DeclarationKind, "field" | "model">, Recogniser>
> = {
  agentLayer: {
    methods: ["agentLayer"],
    read: agentLayer,
    section: SECTIONS.agentLayer,
  },
  constant: { methods: ["constant"], read: constant, section: SECTIONS.constant },
  kind: { methods: ["agents", "patches"], read: kind, section: SECTIONS.kind },
  layer: { methods: ["layer"], read: layer, section: SECTIONS.layer },
  metric: { methods: ["metric"], read: metric, section: SECTIONS.metric },
  parameter: {
    methods: ["choice", "integer", "real"],
    read: parameter,
    section: SECTIONS.parameter,
  },
  projection: { methods: ["projection"], read: projection, section: SECTIONS.projection },
  routine: { methods: [], read: routine, section: SECTIONS.routine },
  rule: { methods: ["rule"], read: rule, section: SECTIONS.rule },
  setup: { methods: ["setup"], read: setup, section: SECTIONS.setup },
  space: {
    methods: [
      "bounded",
      "continuous",
      "hex",
      "ringSystem",
      "smallWorld",
      "space",
      "sphere",
      "topopolis",
      "torus",
    ],
    read: anySpace,
    section: SECTIONS.space,
  },
  tier: { methods: ["tier"], read: tierDeclaration, section: SECTIONS.tier },
  coupling: { methods: ["coupling", "down", "up"], read: coupling, section: SECTIONS.coupling },
};

/**
 * Reads a space: a topopolis or the star system of a ring, as a program of tiers declares them, or a lattice, a sphere or a network.
 * @param request - The declaration.
 * @returns The space.
 */
function anySpace(request: Request): Reading {
  const method = unspell(request.site.callee.method, request.context.language);
  if (method === "topopolis") {
    return topopolis(request);
  }

  return method === "ringSystem" ? ringSystem(request) : space(request);
}

/** The place of the model declaration, which opens the program. */
export const MODEL_SECTION = SECTIONS.model;
