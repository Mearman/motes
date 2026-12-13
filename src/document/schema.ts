import * as z from "zod/mini";
import type { PaletteName } from "@mearman/motes-wasm";
import { SLUG_PATTERN } from "./identifiers.ts";
import { choiceNode, expression, paramNode, statement } from "./schema-nodes.ts";
import { camelName, count, identifier, singleLine, trivia } from "./schema-primitives.ts";
import type { ExpressionKind, StatementKind } from "./schema-nodes.ts";

/** The version of the document format this library writes. A change that makes an older document mean something else, or no longer valid, raises it and adds a migration from the version before; a change that only adds blocks does not. */
export const DOCUMENT_VERSION = 2;

/** The largest salt of a setup block: it is XORed with the seed as an unsigned 32-bit integer. */
export const MAX_SALT = 0xff_ff_ff_ff;

/** The palettes a layer may use; the renderer owns their colours. */
export const PALETTES = [
  "binary",
  "categorical",
  "diverging",
  "sequential",
  "terrain",
  "water",
] as const satisfies readonly PaletteName[];

type PaletteCoverage = Exclude<PaletteName, (typeof PALETTES)[number]> extends never ? true : never;
/** Fails to compile when the engine gains a palette this list lacks. */
export const PALETTES_COVER_THE_ENGINE: PaletteCoverage = true;

const slug = z.string().check(z.regex(SLUG_PATTERN));
const palette = z.enum(PALETTES);
/** A value a choice parameter may take, as in the engine: a number or a string. */
const parameterValue = z.union([z.number(), z.string()]);
const neighbourhood = z.enum(["moore", "von-neumann"]);
const range = z.union([z.tuple([z.number(), z.number()]), z.literal("auto")]);
/** A cell layer's range, whose ends are numbers or arithmetic over the parameters, as a size is. */
const layerRange = z.union([z.tuple([expression, expression]), z.literal("auto")]);

// Declarations: one schema per kind of declaration, keyed by the kind the block language shows. The document is composed from these, so the key set is the list of declaration kinds.

const modelSchema = z.strictObject({
  name: slug,
  title: z.optional(singleLine),
});
const parameterSchema = z.discriminatedUnion("t", [
  z.strictObject({
    def: z.int(),
    id: camelName,
    max: z.int(),
    min: z.int(),
    t: z.literal("int"),
    trivia,
    unit: z.optional(singleLine),
  }),
  z.strictObject({
    def: z.number(),
    id: camelName,
    max: z.number(),
    min: z.number(),
    scale: z.optional(z.enum(["linear", "log"])),
    t: z.literal("real"),
    trivia,
    unit: z.optional(singleLine),
  }),
  z.strictObject({
    choices: z.array(parameterValue).check(z.minLength(1)),
    def: parameterValue,
    id: camelName,
    t: z.literal("choice"),
    trivia,
  }),
]);
const latticeSchema = z.strictObject({
  edge: z.union([z.enum(["torus", "bounded"]), choiceNode]),
  nbr: z.union([neighbourhood, paramNode]),
  sizes: z.array(expression).check(z.minLength(1)),
  trivia,
});
const smallWorldSchema = z.strictObject({
  nodes: expression,
  reach: expression,
  rewiring: expression,
  salt: z.int().check(z.gte(0), z.lte(MAX_SALT)),
  shape: z.literal("smallWorld"),
  trivia,
});
const sphereSchema = z.strictObject({
  frequency: expression,
  shape: z.literal("sphere"),
  trivia,
});
const spaceSchema = z.union([latticeSchema, smallWorldSchema, sphereSchema]);
const fieldSchema = z.discriminatedUnion("t", [
  z.strictObject({
    chunk: z.int().check(z.gte(1)),
    e: expression,
    id: identifier,
    t: z.literal("generated"),
    trivia,
  }),
  z.strictObject({
    id: identifier,
    init: z.number(),
    t: z.enum(["u8", "i32", "f64"]),
    trivia,
  }),
  z.strictObject({
    exp: z.int(),
    id: identifier,
    init: z.number(),
    t: z.literal("conserved"),
    trivia,
  }),
]);
const kindSchema = z.strictObject({
  fields: z.array(fieldSchema),
  id: identifier,
  patch: z.boolean(),
  trivia,
});
const setupSchema = z.strictObject({
  body: z.array(statement),
  salt: z.int().check(z.gte(0), z.lte(MAX_SALT)),
  trivia,
});
const ruleSchema = z.strictObject({
  body: z.array(statement),
  every: z.optional(z.int().check(z.gte(1))),
  mode: z.enum(["sync", "seq"]),
  name: slug,
  on: identifier,
  trivia,
});
const metricSchema = z.strictObject({
  body: z.array(statement),
  e: expression,
  id: camelName,
  trivia,
});
const routineParameterSchema = z.discriminatedUnion("t", [
  z.strictObject({ name: identifier, t: z.literal("number") }),
  z.strictObject({ name: identifier, t: z.literal("numbers") }),
  z.strictObject({ kind: identifier, name: identifier, t: z.literal("mote") }),
]);
const routineSchema = z.discriminatedUnion("t", [
  z.strictObject({
    body: z.array(statement),
    e: expression,
    gives: z.enum(["number", "condition"]),
    id: identifier,
    params: z.array(routineParameterSchema),
    t: z.literal("reporter"),
    trivia,
  }),
  z.strictObject({
    body: z.array(statement),
    id: identifier,
    params: z.array(routineParameterSchema),
    t: z.literal("procedure"),
    trivia,
  }),
]);
const layerSchema = z.strictObject({
  field: identifier,
  kind: identifier,
  label: singleLine,
  palette,
  range: layerRange,
  trivia,
});
const agentLayerSchema = z.strictObject({
  colour: z.discriminatedUnion("by", [
    z.strictObject({ by: z.literal("class"), class: count }),
    z.strictObject({ by: z.literal("field"), field: identifier, palette, range }),
  ]),
  heading: z.optional(z.array(identifier).check(z.minLength(1))),
  kind: identifier,
  label: singleLine,
  size: z.optional(z.strictObject({ field: identifier, range })),
  trivia,
});

/** The schema of each declaration of a document, by the kind of block that declares it. */
export const declarationSchemas = {
  agentLayer: agentLayerSchema,
  field: fieldSchema,
  kind: kindSchema,
  layer: layerSchema,
  metric: metricSchema,
  model: modelSchema,
  parameter: parameterSchema,
  routine: routineSchema,
  rule: ruleSchema,
  setup: setupSchema,
  space: spaceSchema,
} as const;

/** Where a hat block sits on the workspace; the printers and the hash ignore it. */
const positionSchema = z.strictObject({ x: z.number(), y: z.number() });

/**
 * The document: the one thing that is saved or shared. `MotesDocument`, the validator and the JSON Schema all come from this definition; only the recursive types of statements and expressions are written out beside it and checked against it. Structural errors are the schema's; the rules that need the document's own names and types (scopes, modes, field existence) are the validator's.
 */
export const documentSchema = z.strictObject({
  agentLayers: z.array(agentLayerSchema),
  kinds: z.array(kindSchema),
  layers: z.array(layerSchema),
  metrics: z.array(metricSchema),
  name: modelSchema.shape.name,
  params: z.array(parameterSchema),
  routines: z.array(routineSchema),
  rules: z.array(ruleSchema),
  setup: setupSchema,
  space: spaceSchema,
  title: modelSchema.shape.title,
  ui: z.optional(z.record(z.string(), positionSchema)),
  v: z.literal(DOCUMENT_VERSION),
});

/** The motes document. */
export type MotesDocument = z.infer<typeof documentSchema>;
/** A parameter declaration. */
export type Parameter = z.infer<typeof parameterSchema>;
/** The space declaration. */
export type Space = z.infer<typeof spaceSchema>;
/** A cubic lattice space: its edge, neighbourhood and the size of each axis. */
export type Lattice = z.infer<typeof latticeSchema>;
/** A small-world network space: a ring of nodes, each linked to its nearest neighbours, with some links rewired from a stream seeded `seed ^ salt`. */
export type SmallWorldSpace = z.infer<typeof smallWorldSchema>;
/** A geodesic sphere space: the vertices of an icosahedron with each edge divided into `frequency` segments and projected onto the unit sphere. */
export type SphereSpace = z.infer<typeof sphereSchema>;
/** A kind declaration: patches (anchored) or agents (free). */
export type Kind = z.infer<typeof kindSchema>;
/** A field of a kind. */
export type Field = z.infer<typeof fieldSchema>;
/** The setup block. */
export type Setup = z.infer<typeof setupSchema>;
/** A reporter or a procedure. */
export type Routine = z.infer<typeof routineSchema>;
/** A parameter of a reporter or a procedure. */
export type RoutineParameter = z.infer<typeof routineParameterSchema>;
/** A rule. */
export type Rule = z.infer<typeof ruleSchema>;
/** A metric. */
export type Metric = z.infer<typeof metricSchema>;
/** A patch layer. */
export type Layer = z.infer<typeof layerSchema>;
/** An agent layer. */
export type AgentLayer = z.infer<typeof agentLayerSchema>;

/** The kind of a declaration. */
export type DeclarationKind = keyof typeof declarationSchemas;
/** Every kind of block. */
export type BlockKind = ExpressionKind | StatementKind | DeclarationKind;

/**
 * Whether a space is a small-world network rather than a cubic lattice.
 * @param space - The space declaration.
 * @returns True for a network.
 */
export function isSmallWorld(space: Space): space is SmallWorldSpace {
  return "shape" in space && space.shape === "smallWorld";
}

/**
 * Whether a space is a geodesic sphere rather than a cubic lattice or a network.
 * @param space - The space declaration.
 * @returns True for a sphere.
 */
export function isSphere(space: Space): space is SphereSpace {
  return "shape" in space && space.shape === "sphere";
}

function isDeclarationKind(key: string): key is DeclarationKind {
  return Object.hasOwn(declarationSchemas, key);
}

/** The kinds of declaration, read from the schema: the keys of `declarationSchemas`. */
export const DECLARATION_KINDS: readonly DeclarationKind[] =
  Object.keys(declarationSchemas).filter(isDeclarationKind);
