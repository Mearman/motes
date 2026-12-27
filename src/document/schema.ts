import * as z from "zod/mini";
import type { OrbitalBodyKind, PaletteName } from "@mearman/motes-wasm";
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
  /** The name of the first tier, whose space, kinds, setup and rules are the document's own, in a document of tiers. */
  tier: z.optional(identifier),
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
const constantSchema = z.strictObject({ e: expression, id: identifier, trivia });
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
const continuousSchema = z.strictObject({
  bin: expression,
  dimensions: expression,
  edge: z.union([z.enum(["torus", "bounded"]), choiceNode]),
  extent: expression,
  shape: z.literal("continuous"),
  trivia,
});
const hexSchema = z.strictObject({
  columns: expression,
  edge: z.union([z.enum(["torus", "bounded"]), choiceNode]),
  rows: expression,
  shape: z.literal("hex"),
  trivia,
});
const topopolisSchema = z.strictObject({
  axial: expression,
  circ: expression,
  segments: expression,
  shape: z.literal("topopolis"),
  shells: expression,
  trivia,
});
/** The kinds of body of a star system, as the engine names them. */
export const BODY_KINDS = [
  "star",
  "rocky",
  "rockyDead",
  "rockyMined",
  "gasGiant",
  "topopolisSector",
  "spaceDock",
] as const satisfies readonly OrbitalBodyKind[];

type BodyKindCoverage =
  Exclude<OrbitalBodyKind, (typeof BODY_KINDS)[number]> extends never ? true : never;
/** Fails to compile when the engine gains a kind of body this list lacks. */
export const BODY_KINDS_COVER_THE_ENGINE: BodyKindCoverage = true;

const bodySchema = z.strictObject({
  angle: z.number(),
  au: z.number().check(z.gte(0)),
  kind: z.enum(BODY_KINDS),
  name: singleLine,
  speed: z.number(),
});
const ringSystemSchema = z.strictObject({
  bodies: z.array(bodySchema).check(z.minLength(1)),
  ring: identifier,
  sectors: z.int().check(z.gte(1)),
  shape: z.literal("ringSystem"),
  spin: z.number(),
  star: singleLine,
  trivia,
});
const spaceSchema = z.union([
  latticeSchema,
  smallWorldSchema,
  sphereSchema,
  hexSchema,
  continuousSchema,
  topopolisSchema,
  ringSystemSchema,
]);
const fieldSchema = z.discriminatedUnion("t", [
  z.strictObject({
    chunk: z.int().check(z.gte(1)),
    e: expression,
    exp: z.optional(z.int()),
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
  halo: z.optional(z.int().check(z.gte(0))),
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
  z.strictObject({ kind: identifier, name: identifier, t: z.literal("motes") }),
]);
const routineResultSchema = z.union([
  z.enum(["number", "condition", "numbers"]),
  z.strictObject({ kind: identifier, t: z.enum(["mote", "motes"]) }),
]);
const routineSchema = z.discriminatedUnion("t", [
  z.strictObject({
    body: z.array(statement),
    e: expression,
    gives: routineResultSchema,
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

const tierSchema = z.strictObject({
  id: identifier,
  kinds: z.array(kindSchema),
  rules: z.array(ruleSchema),
  setup: z.optional(setupSchema),
  space: spaceSchema,
  trivia,
});
/** A tier after the first as its block declares it: its name, with its space and kinds in the block's sections and its setup and rules in hats of their own. */
const tierDeclarationSchema = z.strictObject({ id: identifier, trivia });
const fieldRefSchema = z.strictObject({ field: identifier, kind: identifier });
const couplingSchema = z.strictObject({
  child: identifier,
  down: z.array(statement),
  every: z.int().check(z.gte(1)),
  ledgers: z.array(z.strictObject({ from: fieldRefSchema, to: fieldRefSchema })),
  name: slug,
  parent: identifier,
  trivia,
  up: z.array(statement),
});
const elsewhereSchema = z.strictObject({ field: fieldRefSchema, reporter: identifier });
const projectionSchema = z.strictObject({
  alert: z.optional(fieldRefSchema),
  climate: z.optional(identifier),
  day: z.optional(identifier),
  elsewhere: z.optional(z.array(elsewhereSchema).check(z.minLength(1))),
  focus: z.optional(camelName),
  population: z.optional(fieldRefSchema),
  ring: identifier,
  segment: z.optional(identifier),
  temperature: z.optional(fieldRefSchema),
  template: z.optional(identifier),
  trivia,
  window: z.optional(identifier),
});

/** The schema of each declaration of a document, by the kind of block that declares it. */
export const declarationSchemas = {
  agentLayer: agentLayerSchema,
  constant: constantSchema,
  coupling: couplingSchema,
  field: fieldSchema,
  kind: kindSchema,
  layer: layerSchema,
  metric: metricSchema,
  model: modelSchema,
  parameter: parameterSchema,
  projection: projectionSchema,
  routine: routineSchema,
  rule: ruleSchema,
  setup: setupSchema,
  space: spaceSchema,
  tier: tierDeclarationSchema,
} as const;

/** Where a hat block sits on the workspace; the printers and the hash ignore it. */
const positionSchema = z.strictObject({ x: z.number(), y: z.number() });

/**
 * The document: the one thing that is saved or shared. `MotesDocument`, the validator and the JSON Schema all come from this definition; only the recursive types of statements and expressions are written out beside it and checked against it. Structural errors are the schema's; the rules that need the document's own names and types (scopes, modes, field existence) are the validator's.
 */
export const documentSchema = z.strictObject({
  agentLayers: z.array(agentLayerSchema),
  /** The named constants of the model, each worked out from the parameters and the constants before it, in a document that has any. */
  constants: z.optional(z.array(constantSchema)),
  /** The couplings between the tiers of a document of tiers. */
  couplings: z.optional(z.array(couplingSchema)),
  kinds: z.array(kindSchema),
  layers: z.array(layerSchema),
  metrics: z.array(metricSchema),
  name: modelSchema.shape.name,
  params: z.array(parameterSchema),
  /** How the ring of a document of tiers and the star system around it are drawn. */
  projection: z.optional(projectionSchema),
  routines: z.array(routineSchema),
  rules: z.array(ruleSchema),
  setup: setupSchema,
  space: spaceSchema,
  tier: modelSchema.shape.tier,
  /** The tiers after the first, each a world of its own in one atlas, in a document of tiers. */
  tiers: z.optional(z.array(tierSchema)),
  title: modelSchema.shape.title,
  ui: z.optional(z.record(z.string(), positionSchema)),
  v: z.literal(DOCUMENT_VERSION),
});

/** The motes document. */
export type MotesDocument = z.infer<typeof documentSchema>;
/** A parameter declaration. */
export type Parameter = z.infer<typeof parameterSchema>;
/** A named constant: a number worked out from numbers, the parameters and the constants declared before it when a world is built. */
export type Constant = z.infer<typeof constantSchema>;
/** The space declaration. */
export type Space = z.infer<typeof spaceSchema>;
/** A cubic lattice space: its edge, neighbourhood and the size of each axis. */
export type Lattice = z.infer<typeof latticeSchema>;
/** A small-world network space: a ring of nodes, each linked to its nearest neighbours, with some links rewired from a stream seeded `seed ^ salt`. */
export type SmallWorldSpace = z.infer<typeof smallWorldSchema>;
/** A topopolis space: a ring of segments around a star, each a cylinder of axial, circumferential and radial cells, in the engine's canonical geometry. */
export type TopopolisSpace = z.infer<typeof topopolisSchema>;
/** The star system of a topopolis ring: its bodies, then the sectors and docks the engine places along another tier's topopolis. */
export type RingSystemSpace = z.infer<typeof ringSystemSchema>;
/** A body of a ring system that comes before the ring's: the star or a planet. */
export type Body = z.infer<typeof bodySchema>;
/** A tier after the first: a world of its own with its space, kinds, rules and setup. */
export type Tier = z.infer<typeof tierSchema>;
/** A coupling between two tiers. */
export type Coupling = z.infer<typeof couplingSchema>;
/** How a topopolis ring and the star system around it are drawn: the ring's tier, the tier that simulates some of its segments in detail, the fields read of each body and the reporters of each segment. */
export type Projection = z.infer<typeof projectionSchema>;
/** A geodesic sphere space: the vertices of an icosahedron with each edge divided into `frequency` segments and projected onto the unit sphere. */
export type SphereSpace = z.infer<typeof sphereSchema>;
/** A hexagonal lattice space: `columns` pointy-top hexagons along q and `rows` along r in axial coordinates, both axes wrapped on a torus edge and open on a bounded one. */
export type HexSpace = z.infer<typeof hexSchema>;
/** A continuous space: `dimensions` axes each `extent` long, wrapped on a torus edge and open on a bounded one, cut into cubic bins of side `bin` that are its cells. */
export type ContinuousSpace = z.infer<typeof continuousSchema>;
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
/** What a reporter gives: a number, a condition, a list of numbers, a mote of a kind or a list of the motes of a kind. */
export type RoutineResult = z.infer<typeof routineResultSchema>;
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

/**
 * Whether a space is a hexagonal lattice.
 * @param space - The space declaration.
 * @returns True for a hexagonal lattice.
 */
export function isHex(space: Space): space is HexSpace {
  return "shape" in space && space.shape === "hex";
}

/**
 * Whether a space is continuous: axes of real coordinates cut into cubic bins, which are its cells.
 * @param space - The space declaration.
 * @returns True for a continuous space.
 */
export function isContinuous(space: Space): space is ContinuousSpace {
  return "shape" in space && space.shape === "continuous";
}

/**
 * Whether a space is a topopolis.
 * @param space - The space declaration.
 * @returns True for a topopolis.
 */
export function isTopopolis(space: Space): space is TopopolisSpace {
  return "shape" in space && space.shape === "topopolis";
}

/**
 * Whether a space is the star system of a ring.
 * @param space - The space declaration.
 * @returns True for a ring system.
 */
export function isRingSystem(space: Space): space is RingSystemSpace {
  return "shape" in space && space.shape === "ringSystem";
}

/** A tier of a document as the printers and the validator walk it: the first tier is the document's own space, kinds, setup and rules. */
export interface TierView {
  /** The tier's name: absent for the one tier of a document of one world. */
  readonly id: string | undefined;
  /** Where the tier's members are in the document: the root for the first tier, `["tiers", i]` for the others. */
  readonly path: readonly (string | number)[];
  readonly space: Space;
  readonly kinds: readonly Kind[];
  readonly rules: readonly Rule[];
  readonly setup: Setup | undefined;
}

/**
 * The tiers of a document in order: one unnamed tier for a document of one world.
 * @param document - The document.
 * @returns The tiers.
 */
export function tiersOf(document: MotesDocument): readonly TierView[] {
  return [
    {
      id: document.tier,
      kinds: document.kinds,
      path: [],
      rules: document.rules,
      setup: document.setup,
      space: document.space,
    },
    ...(document.tiers ?? []).map((tier, index) => ({
      id: tier.id,
      kinds: tier.kinds,
      path: ["tiers", index],
      rules: tier.rules,
      setup: tier.setup,
      space: tier.space,
    })),
  ];
}
