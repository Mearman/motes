import {
  agentColourNames,
  agentSizeNames,
  ABSENT,
  DEFAULT_PALETTE,
  numberRangeNames,
} from "./plan.ts";

/** A block's fields by name. */
type Fields = Readonly<Record<string, number | string>>;

function memberOf(node: unknown, key: string): unknown {
  return typeof node === "object" && node !== null && !Array.isArray(node)
    ? Reflect.get(node, key)
    : undefined;
}

/**
 * The fields of a range of numbers typed into a block: its mode and its ends. An automatic range shows the ends a fixed one starts from, 0 to 1, which it does not read back.
 * @param key - The range's name.
 * @param range - `"auto"`, a pair of numbers, or absent.
 * @returns The fields by name.
 */
function numberRangeFields(key: string, range: unknown): Fields {
  const names = numberRangeNames(key);
  const ends: readonly unknown[] = Array.isArray(range) ? range : [];
  const [min, max] = ends;

  return {
    [names.max]: typeof max === "number" ? max : 1,
    [names.min]: typeof min === "number" ? min : 0,
    [names.mode]: Array.isArray(range) ? "fixed" : "auto",
  };
}

/**
 * Reads a range of numbers from a block's fields.
 * @param fields - The block's fields.
 * @param key - The range's name.
 * @returns `"auto"`, or the pair of numbers.
 */
function readNumberRange(fields: Readonly<Record<string, unknown>>, key: string): unknown {
  const names = numberRangeNames(key);

  return fields[names.mode] === "auto" ? "auto" : [fields[names.min], fields[names.max]];
}

/**
 * The fields of an agent layer's colour. The fields of the way the colour does not follow show what they start at, which the document does not hold and does not read back.
 * @param key - The member's name.
 * @param colour - The document's colour: a class, or a field with its palette and range.
 * @returns The fields by name.
 */
export function agentColourFields(key: string, colour: unknown): Fields {
  const names = agentColourNames(key);
  const classOf = memberOf(colour, "class");
  const fieldOf = memberOf(colour, "field");
  const paletteOf = memberOf(colour, "palette");

  return {
    [names.by]: memberOf(colour, "by") === "field" ? "field" : "class",
    [names.class]: typeof classOf === "number" ? classOf : 0,
    [names.field]: typeof fieldOf === "string" ? fieldOf : "",
    [names.palette]: typeof paletteOf === "string" ? paletteOf : DEFAULT_PALETTE,
    ...numberRangeFields(`${key}_range`, memberOf(colour, "range")),
  };
}

/**
 * Reads an agent layer's colour from a block's fields.
 * @param fields - The block's fields.
 * @param key - The member's name.
 * @returns The colour: only the members of the way it follows.
 */
export function readAgentColour(fields: Readonly<Record<string, unknown>>, key: string): unknown {
  const names = agentColourNames(key);

  return fields[names.by] === "field"
    ? {
        by: "field",
        field: fields[names.field],
        palette: fields[names.palette],
        range: readNumberRange(fields, `${key}_range`),
      }
    : { by: "class", class: fields[names.class] };
}

/**
 * The fields of an agent layer's size.
 * @param key - The member's name.
 * @param size - The document's size: a field and its range, or absent.
 * @returns The fields by name.
 */
export function agentSizeFields(key: string, size: unknown): Fields {
  const names = agentSizeNames(key);
  const fieldOf = memberOf(size, "field");

  return {
    [names.by]: size === undefined ? ABSENT : "field",
    [names.field]: typeof fieldOf === "string" ? fieldOf : "",
    ...numberRangeFields(`${key}_range`, memberOf(size, "range")),
  };
}

/**
 * Reads an agent layer's size from a block's fields.
 * @param fields - The block's fields.
 * @param key - The member's name.
 * @returns The size, or undefined when the marks are all one size.
 */
export function readAgentSize(fields: Readonly<Record<string, unknown>>, key: string): unknown {
  const names = agentSizeNames(key);

  return fields[names.by] === "field"
    ? { field: fields[names.field], range: readNumberRange(fields, `${key}_range`) }
    : undefined;
}
