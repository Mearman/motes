import { agentColourNames, agentSizeNames, ABSENT, DEFAULT_PALETTE } from "./plan.ts";

/** A block's fields by name. */
type Fields = Readonly<Record<string, number | string>>;

function memberOf(node: unknown, key: string): unknown {
  return typeof node === "object" && node !== null && !Array.isArray(node)
    ? Reflect.get(node, key)
    : undefined;
}

/**
 * The fields of an agent layer's colour. The fields of the way the colour does not follow show what they start at, which the document does not hold and does not read back. The range's own are drawn apart, since its ends are sockets.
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
  };
}

/**
 * Reads an agent layer's colour from a block's fields.
 * @param fields - The block's fields.
 * @param key - The member's name.
 * @param range - The range its block holds, which only a colour by a field has.
 * @returns The colour: only the members of the way it follows.
 */
export function readAgentColour(
  fields: Readonly<Record<string, unknown>>,
  key: string,
  range: unknown,
): unknown {
  const names = agentColourNames(key);

  return fields[names.by] === "field"
    ? {
        by: "field",
        field: fields[names.field],
        palette: fields[names.palette],
        range,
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
  };
}

/**
 * Reads an agent layer's size from a block's fields.
 * @param fields - The block's fields.
 * @param key - The member's name.
 * @param range - The range its block holds, which only a size by a field has.
 * @returns The size, or undefined when the marks are all one size.
 */
export function readAgentSize(
  fields: Readonly<Record<string, unknown>>,
  key: string,
  range: unknown,
): unknown {
  const names = agentSizeNames(key);

  return fields[names.by] === "field" ? { field: fields[names.field], range } : undefined;
}
