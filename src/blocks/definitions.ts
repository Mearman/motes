import { blockFromSource } from "./block-model.ts";
import type { Block, Slot } from "./block-model.ts";
import HUES from "./colours.json" with { type: "json" };
import type { KindCategory } from "./kinds.ts";
import { layoutIn } from "./language.ts";
import type { Language } from "./language.ts";

/**
 * One argument of a block's message: a field or an input, in the JSON form block editors such as Blockly read.
 */
export type BlockArgument =
  | { readonly type: "field_input"; readonly name: string; readonly text: string }
  | { readonly type: "field_label"; readonly text: string }
  | { readonly type: "input_dummy" }
  | { readonly type: "input_statement"; readonly name: string }
  | { readonly type: "input_value"; readonly name: string };

/**
 * A block type as plain data: what a block of one syntax kind looks like when it is first made, its colour and its tooltip.
 */
export interface BlockDefinition {
  /** The block type, `ts_` followed by the syntax kind name. */
  readonly type: string;
  /** The syntax kind name. */
  readonly kind: string;
  readonly category: KindCategory;
  /** The message, one `%n` placeholder per argument, so no token text is ever read as markup. */
  readonly message0: string;
  readonly args0: readonly BlockArgument[];
  /** The hue of the block, chosen by its category. */
  readonly colour: number;
  readonly tooltip: string;
  /** Whether its inputs sit on one row. */
  readonly inputsInline: boolean;
  /** Whether a block of this kind stands in a list of statements when it is made, rather than in a place for a value. */
  readonly statement: boolean;
  /** The source a new block of the kind is made from, `undefined` when it is not offered on its own. */
  readonly template: string | undefined;
}

const STATEMENT_CATEGORIES = new Set<KindCategory>(["declaration", "statement"]);

/**
 * The block type of a syntax kind: the language's id, an underscore and the kind name, so the block types of several languages never clash.
 * @param language - The language.
 * @param kind - A syntax kind name.
 * @returns The block type.
 */
export function blockTypeOf(language: Language, kind: string): string {
  return `${language.id}_${kind}`;
}

/**
 * The hue of a syntax kind's blocks, chosen by the language's category of the kind.
 * @param language - The language.
 * @param kind - A syntax kind name.
 * @returns A hue in degrees.
 */
export function hueOf(language: Language, kind: string): number {
  return HUES[language.categoryOf(kind)];
}

/**
 * The name of a field that shows a token, or of an input, at a position in a block.
 * @param prefix - `T` for a token field, `V` for a value input, `S` for a statement input, `L` for an input of a separated list.
 * @param slot - The slot's position in the block.
 * @param item - The item's position in a list slot, if the name is for one item.
 * @returns The name.
 */
export function slotName(prefix: "L" | "S" | "T" | "V", slot: number, item?: number): string {
  return item === undefined
    ? `${prefix}${String(slot)}`
    : `${prefix}${String(slot)}_${String(item)}`;
}

function argumentsOfSlot(slot: Slot, index: number): readonly BlockArgument[] {
  if (slot.type === "token") {
    if (slot.display === "hidden") {
      return [];
    }

    return slot.display === "field"
      ? [{ name: slotName("T", index), text: slot.text, type: "field_input" }]
      : [{ text: slot.text, type: "field_label" }];
  }
  if (slot.type === "value") {
    return [{ name: slotName("V", index), type: "input_value" }];
  }
  if (slot.form === "statements") {
    return [{ name: slotName("S", index), type: "input_statement" }];
  }
  if (slot.form === "inline") {
    return slot.items.map((item, position) => ({
      name: slotName("T", index, position),
      text: item.slots[0]?.type === "token" ? item.slots[0].text : "",
      type: "field_input",
    }));
  }

  // A separated list shows its items and one empty input more, where a new item is dropped.
  return [...slot.items, undefined].map((_, position) => ({
    name: slotName("L", index, position),
    type: "input_value",
  }));
}

/**
 * The message arguments of a block: its visible tokens as fields and labels, and an input for each place for a block.
 * @param block - A block.
 * @returns The arguments in order.
 */
export function argumentsOf(block: Block): readonly BlockArgument[] {
  return block.slots.flatMap(argumentsOfSlot);
}

function messageOf(count: number): string {
  return Array.from({ length: count }, (_, index) => `%${String(index + 1)}`).join(" ");
}

/** Splits a kind name into words: `VariableStatement` reads `variable statement`. */
function wordsOf(kind: string): string {
  return kind.replaceAll(/(?<=[a-z])(?=[A-Z])/g, " ").toLowerCase();
}

function genericArguments(language: Language, kind: string): readonly BlockArgument[] {
  const category = language.categoryOf(kind);
  if (
    category === "statement" ||
    category === "declaration" ||
    category === "expression" ||
    category === "type" ||
    category === "jsx" ||
    category === "list"
  ) {
    return [{ text: wordsOf(kind), type: "field_label" }];
  }

  return [
    {
      name: slotName("T", 0),
      text: language.tokenText(kind) ?? wordsOf(kind),
      type: "field_input",
    },
  ];
}

function definitionOf(language: Language, kind: string): BlockDefinition {
  const category = language.categoryOf(kind);
  const layout = layoutIn(language, kind);
  const template = layout?.template;
  const args =
    template === undefined
      ? genericArguments(language, kind)
      : argumentsOf(blockFromSource(language, template, kind));

  return {
    args0: args,
    category,
    colour: HUES[category],
    inputsInline: !STATEMENT_CATEGORIES.has(category),
    kind,
    message0: messageOf(args.length),
    statement: STATEMENT_CATEGORIES.has(category),
    template,
    tooltip: layout?.tooltip ?? `${wordsOf(kind)} (${category})`,
    type: blockTypeOf(language, kind),
  };
}

const cache = new WeakMap<Language, readonly BlockDefinition[]>();

/**
 * Every block type of a language, one per syntax kind, derived once from its kinds and hand-designed layouts: a kind with a layout takes its first shape from the layout's template, any other kind a generic shape (a label naming a branch, an editable field holding a token). Colours and categories come from the language's own categories, so a language needs no definitions of its own.
 * @param language - The language.
 * @returns The definitions, in the order of the language's kinds.
 */
export function blockDefinitions(language: Language): readonly BlockDefinition[] {
  const known = cache.get(language);
  if (known !== undefined) {
    return known;
  }
  const definitions = language.kindNames.map((kind) => definitionOf(language, kind));
  cache.set(language, definitions);

  return definitions;
}
