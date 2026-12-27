/** Where a diagnostic points: the keys and indices from the document's root to the value at fault. */
export type DocumentPath = readonly (number | string)[];

/**
 * Every rule a document is checked against, with what it demands. `version` and `schema` come from reading the document; the others are the validator's. A rule has one entry here, and the tests cover each one.
 */
export const VALIDATION_RULES = {
  "axis-range": "A constant axis of a coordinate is a whole number from 0 below the space's axes.",
  "call-arity":
    "A call gives a routine the number of arguments it takes, each of the type of its parameter.",
  "change-form":
    "A write of a field to the same field of the same mote plus an amount is a change block, never a set block, since both print as the same text and a program is read back as a change.",
  "choice-literal":
    "A test of a choice parameter names a choice parameter with text choices and one of its choices.",
  "colour-class": "An agent layer's colour class is one of the categorical palette's classes.",
  "comment-form":
    "A comment block carries blank lines before it and nothing else, and is not directly followed (no blank line between) by a block that is not a comment, since the comment would read back as that block's own comment line.",
  "constant-value":
    "A constant is worked out from numbers, numeric parameters, the constants declared before it, arithmetic and maths only.",
  "conserved-write":
    "A conserved field changes only through a transfer in a rule; only the setup writes it, to establish the total.",
  "coupling-effect":
    "A coupling reads and writes the motes of its two tiers and records watermarks; it never draws, spawns, removes, moves, transfers or changes a pen.",
  "dense-visit":
    "A tier that can have more cells than a tick may visit has its patches visited only by a rule with a halo, and no block lists them all.",
  "duplicate-name":
    "A name is declared once in its namespace: parameters, constants and kinds share one, fields are per kind, rules and metrics are one each, and a spawn names a field once.",
  "effect-place":
    "An agent is removed and a conserved field transferred only in a rule, by a block or by a call, and the field is of the kind the rule visits.",
  "field-init":
    "A field's initial value fits its type (u8 in 0 to 255, i32 in the 32-bit range) and a conserved field's lies on its quantum.",
  "focus-place": "A focus region is added only in a setup, to its own tier.",
  "generated-field": "A generated field belongs to a patches kind.",
  "generator-purity":
    "A generated field is computed from its cell's position, the parameters and the seed alone, so it never reads a field or the world, draws, or calls a routine that does.",
  "immutable-local": "A loop variable is never assigned.",
  "kind-mismatch": "A list or mote has the kind the block names.",
  "layer-range":
    "A layer's fixed range has its low end below its high end, and an end that is not a number reads numbers, numeric parameters, constants, arithmetic and maths only.",
  "ledger-field":
    "A ledger joins a conserved field of the parent tier to a conserved field of the child tier with the same quantum.",
  "loop-control":
    "A break or a continue is inside a loop of the same rule, setup, procedure or metric, never in a routine called from a loop.",
  "loop-nesting":
    "Loops nest at most four deep in one body, and the constant counts and guards of nested loops multiply to at most 256 passes for each cell of the largest registered world, so a tick has a computable ceiling.",
  "math-arity": "A maths function gets the number of arguments it takes.",
  "metric-reporter":
    "A metric reads the world and computes, so it never writes and never draws, and a fold in it runs in the order of the list it loops over.",
  "network-space":
    "A small-world network has at least four nodes, a ring that holds its reach (at least twice the reach plus two nodes) and a rewiring from 0 to 1, refused only when no value in the constants and parameter ranges can satisfy it; a combination of values the ranges allow but the network cannot hold is refused when the world is built.",
  "no-patches": "A block that needs the patches is used only when a patches kind is declared.",
  "no-visited-mote": "The visited mote exists only inside a rule.",
  "noise-octaves": "A constant number of octaves of fractal noise is a whole number of at least 1.",
  "parameter-range":
    "A parameter's default lies within its range (or among its choices), an integer parameter is integral and a range has its low end below its high end.",
  "patch-kind-count": "At most one kind is a patches kind.",
  "pen-mote":
    "A rule changes the pen of the mote it visits only, itself or by a call; the setup changes any mote's, and a metric or reporter none.",
  "position-arity":
    "A position and an agent layer's heading have one component per axis of the space, a number of components the dimensions of a continuous space can have when a parameter chooses them.",
  "projection-field":
    "A reading of a projection is a field of a patch of the star system around its ring, and what is elsewhere a field of a patch of its window, each once.",
  "projection-reporter":
    "A projection names reporters that give a number and never draw or write: of one number for a segment, and of four for a cell of a segment elsewhere.",
  "projection-window":
    "The ring and the window of a projection are tiers whose spaces are topopolises, a window comes with the reporter of its segments, and a focus, a whole-number parameter, and what is elsewhere come only with a window.",
  "read-place":
    "A rule never counts a kind, totals a field over one or lists all its agents, and a coupling reads fields and totals, never how many agents there are or where, whether by a block or by a call.",
  "redeclared-local":
    "A local is declared once, never again while it is in scope, and never under the name of a parameter, constant or kind.",
  "repeat-count":
    "A constant repeat count is a whole number from 0 to the most passes a loop may have, which is twice the cells of the largest registered world, a constant radius in steps of a cell is a non-negative whole number, and a constant radius of near is a finite distance of at least 0.",
  "reporter-effect":
    "A reporter reads and computes: it never writes, so the order its caller evaluates it in is not part of the meaning.",
  "reserved-identifier":
    "A name the user writes is not a keyword or a name of the model API in either language, nor, for a field, a member of a mote.",
  "routine-recursion":
    "A routine never calls itself, directly or through others, so every program terminates.",
  schema: "The document has the shape its version defines.",
  "sequential-only":
    "A rule that runs all motes at once writes and removes only the visited mote, itself or by a call, so a write to another mote or the death of another mote needs a sequential rule.",
  "signal-place":
    "The signals and links of a cell are read, and a signal is emitted, only in a rule, at the cell it visits.",
  "space-block":
    "A block that reads a topopolis, a star system or a continuous space is used in a tier whose space is one.",
  "space-neighbourhood":
    "A neighbourhood given by a parameter names a choice parameter whose choices are all moore or von-neumann.",
  "space-size":
    "A size is a whole number of at least 1, an integer parameter whose smallest value is at least 1, or a constant, arithmetic and maths over numbers and parameters, which is computed when a world is built; the extent and bin of a continuous space are lengths, finite and positive, as a number, a numeric parameter or such arithmetic; and a topopolis can have at least 3 segments, and 1 cell around it or a multiple of 4.",
  "stop-position":
    "A stop ends a rule, the setup or a procedure, never a metric or a reporter, which must give a value.",
  "tier-kind":
    "A rule and a setup name kinds of their own tier, a coupling those of its parent and child, and a metric any kind.",
  "tier-structure":
    "A document of tiers names its first tier and every other uniquely, a ring system's ring is a tier whose space is a topopolis, and a coupling joins two different tiers.",
  "transfer-field": "A transfer moves a conserved field.",
  "type-mismatch":
    "Every input has the type its block takes: number, condition, mote, list or position.",
  "unknown-constant": "A constant named is declared, before the constant that reads it.",
  "unknown-field": "A field named is declared on the kind.",
  "unknown-kind": "A kind named is declared.",
  "unknown-local": "A local named is declared earlier in the same or an enclosing block.",
  "unknown-parameter": "A parameter named is declared.",
  "unknown-routine": "A reporter or procedure called is declared.",
  version: "The document's version is one this library reads.",
  "watermark-place": "A watermark is recorded only in a coupling.",
  "woken-place": "The woken cells of a tier are read only in a metric.",
  "wrong-kind-class": "A block that needs patches or agents gets the one it needs.",
} as const;

/** The identifier of a rule. */
export type RuleId = keyof typeof VALIDATION_RULES;

/** One finding: where, which rule and why. */
export interface Diagnostic {
  /** The path from the document's root to the value at fault. */
  readonly path: DocumentPath;
  /** The rule broken. */
  readonly rule: RuleId;
  /** Why, naming the values involved. */
  readonly message: string;
}
