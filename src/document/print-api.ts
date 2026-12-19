import { RESERVED_IDENTIFIERS } from "./identifiers.ts";
import type { Language } from "./print-precedence.ts";

/**
 * The model API's members whose Python name differs from the TypeScript one, by the TypeScript name: the names that would shadow a Python builtin, and snake case for camel case. Every other member has one name in both languages. The one table both printers spell API members by; the model API's own member table must list exactly these differences.
 */
export const API_SPELLINGS: Readonly<Record<string, string>> = {
  abs: "absolute",
  agentLayer: "agent_layer",
  byCell: "by_cell",
  cellIndex: "cell_index",
  cellOf: "cell_of",
  cellsWithin: "cells_within",
  centreOf: "centre_of",
  clearDrawing: "clear_drawing",
  countWhere: "count_where",
  emptyMotes: "empty_motes",
  firstOccupant: "first_occupant",
  fractalNoise: "fractal_noise",
  groupSizes: "group_sizes",
  includesValue: "includes_value",
  itemAt: "item_at",
  lightDelay: "light_delay",
  linkDelays: "link_delays",
  linkTargets: "link_targets",
  lengthOf: "length_of",
  max: "maximum",
  meanNearestNeighbour: "mean_nearest_neighbour",
  min: "minimum",
  moveTo: "move_to",
  neighboursOf: "neighbours_of",
  occupantsAt: "occupants_at",
  orbitPosition: "orbit_position",
  penDown: "pen_down",
  penUp: "pen_up",
  pow: "power",
  range: "upto",
  ringSystem: "ring_system",
  setPenColour: "set_pen_colour",
  setPenWidth: "set_pen_width",
  smallWorld: "small_world",
  takeFirst: "take_first",
  valueNoise: "value_noise",
  withAppended: "with_appended",
  withItemAt: "with_item_at",
};

/** The names of the options the model API's declarations take, by the TypeScript name, where the Python keyword differs. */
const OPTION_SPELLINGS: Readonly<Record<string, string>> = {
  class: "class_",
  colourBy: "colour_by",
  colourRange: "colour_range",
  max: "maximum",
  min: "minimum",
  sizeBy: "size_by",
  sizeRange: "size_range",
};

/**
 * The name of a declaration's option in a language.
 * @param name - The option's TypeScript name.
 * @param language - The language.
 * @returns The key of the options object, or the keyword argument.
 */
export function optionName(name: string, language: Language): string {
  return language === "python" ? (OPTION_SPELLINGS[name] ?? name) : name;
}

/** The functions and constructors a printed program imports from the model API, by TypeScript name. */
const MODULE_MEMBERS: readonly string[] = [
  "INFINITY",
  "abs",
  "ascending",
  "attempts",
  "below",
  "ceil",
  "cellIndex",
  "cellOf",
  "cellsWithin",
  "centreOf",
  "chance",
  "conserved",
  "coordinate",
  "cos",
  "count",
  "divide",
  "emit",
  "emptyMotes",
  "exp",
  "f64",
  "floor",
  "fmod",
  "focus",
  "fractalNoise",
  "generated",
  "groupSizes",
  "hypot",
  "i32",
  "includesValue",
  "itemAt",
  "lengthOf",
  "lightDelay",
  "linkDelays",
  "linkTargets",
  "log",
  "max",
  "meanNearestNeighbour",
  "min",
  "model",
  "nearest",
  "neighboursOf",
  "orbitPosition",
  "pick",
  "position",
  "pow",
  "random",
  "range",
  "received",
  "seed",
  "sin",
  "spawn",
  "sqrt",
  "takeFirst",
  "tick",
  "total",
  "transfer",
  "u8",
  "valueNoise",
  "watermark",
  "withAppended",
  "withItemAt",
  "without",
  "woken",
  "xor",
];

/** The TypeScript names of the functions and constructors a printed program imports from the model API. */
export const API_MEMBER_NAMES: ReadonlySet<string> = new Set(MODULE_MEMBERS);

/**
 * The name of an API member in a language.
 * @param name - The member's TypeScript name.
 * @param language - The language to spell it in.
 * @returns The name there.
 */
export function spell(name: string, language: Language): string {
  return language === "python" ? (API_SPELLINGS[name] ?? name) : name;
}

/** Every name a printed program binds at module level besides the user's: the API's functions in both spellings, and the words reserved in either language. */
const COLLISIONS: ReadonlySet<string> = new Set([
  ...RESERVED_IDENTIFIERS,
  ...MODULE_MEMBERS,
  ...MODULE_MEMBERS.map((name) => spell(name, "python")),
]);

const TRAILING_UNDERSCORES = /_+$/u;

/**
 * The name a user's identifier prints as. An identifier that is, or is the name of, an API member or a reserved word in either language takes one more trailing underscore (`minimum` prints as `minimum_`, and so does the user's own `minimum_` as `minimum__`), which keeps the mapping one to one so a parser can undo it by dropping one underscore. Every other name prints as written.
 * @param name - The identifier as the document holds it.
 * @returns The name in both languages.
 */
export function renameIdentifier(name: string): string {
  return COLLISIONS.has(name.replace(TRAILING_UNDERSCORES, "")) ? `${name}_` : name;
}

/**
 * The identifier a printed name stands for: the inverse of `renameIdentifier`.
 * @param printed - A name as it appears in a printed program.
 * @returns The document's identifier, or `undefined` when no identifier prints as the name, which is the case for the name of an API member or a reserved word that carries no added underscore.
 */
export function restoreIdentifier(printed: string): string | undefined {
  const base = printed.replace(TRAILING_UNDERSCORES, "");
  if (!COLLISIONS.has(base)) {
    return printed;
  }

  return printed.endsWith("_") ? printed.slice(0, -1) : undefined;
}

/**
 * The TypeScript name of an API member from its name in a language.
 * @param name - The member's name as the language spells it.
 * @param language - The language.
 * @returns The TypeScript name, which is the name itself when the language spells it the same.
 */
export function unspell(name: string, language: Language): string {
  if (language === "typescript") {
    return name;
  }

  return Object.entries(API_SPELLINGS).find(([, python]) => python === name)?.[0] ?? name;
}

/**
 * The names the program imports from the model API, in the language's spelling and sorted.
 * @param used - The TypeScript names of the members used.
 * @param language - The language.
 * @returns The names.
 */
export function importedNames(used: ReadonlySet<string>, language: Language): string[] {
  return [...used].map((name) => spell(name, language)).toSorted();
}

/** Every module-level name the language reserves for the API, which generated names must avoid. */
export const API_NAMES: ReadonlySet<string> = new Set([
  ...MODULE_MEMBERS,
  ...MODULE_MEMBERS.map((name) => spell(name, "python")),
]);
