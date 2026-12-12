import { blockDefinitions, blockFromSource, hueOf } from "@mearman/motes/blocks";
import type { Language, PaletteEntry } from "@mearman/motes/blocks";
import type * as Blockly from "blockly/core";
import { hueStyle } from "../theme/hue-style.ts";
import { toolboxStateOf } from "./blockly-shape.ts";
import type { BlockState } from "./blockly-shape.ts";

/** A block offered in the toolbox, in the block editor's JSON form. */
export type ToolboxBlock = Omit<BlockState, "id"> & { readonly kind: "block" };

/** How many names the palette offers at once: enough to browse, few enough to scan. */
export const NAMES_SHOWN = 60;

function block(language: Language, source: string, kind: string, statement: boolean): ToolboxBlock {
  const state = toolboxStateOf(
    language,
    blockFromSource(language, source, kind),
    statement ? "statement" : "value",
  );

  return { ...state, kind: "block" };
}

function category(
  name: string,
  colour: number,
  contents: readonly ToolboxBlock[],
): Blockly.utils.toolbox.StaticCategoryInfo {
  return {
    categorystyle: hueStyle(colour),
    colour: undefined,
    contents: [...contents],
    cssconfig: undefined,
    hidden: undefined,
    id: undefined,
    kind: "category",
    name,
  };
}

/**
 * Builds the toolbox of a language: its statement and expression templates from the block definitions, and the names the palette offers, as blocks ready to drop. Categories and colours come from the language's own categories, so every language gets a toolbox with no code of its own.
 * @param language - The language.
 * @param entries - The palette's names, best first; empty before the palette has loaded.
 * @returns The toolbox.
 */
export function toolboxOf(
  language: Language,
  entries: readonly PaletteEntry[],
): Blockly.utils.toolbox.ToolboxInfo {
  const templates = blockDefinitions(language).flatMap(({ kind, statement, template }) =>
    template === undefined ? [] : [{ kind, statement, template }],
  );
  const statements = templates.filter((definition) => definition.statement);
  const expressions = templates.filter((definition) => !definition.statement);
  const named = entries.slice(0, NAMES_SHOWN).flatMap((entry) => {
    try {
      return [block(language, entry.snippet, entry.blockKind, false)];
    } catch {
      // A name the language cannot write as a block on its own, such as a reserved word, is left out of the toolbox.
      return [];
    }
  });
  const contents = [
    category(
      "Statements",
      hueOf(language, statements[0]?.kind ?? language.syntax.fileKind),
      statements.map((definition) => block(language, definition.template, definition.kind, true)),
    ),
    category(
      "Expressions",
      hueOf(language, expressions[0]?.kind ?? language.syntax.fileKind),
      expressions.map((definition) => block(language, definition.template, definition.kind, false)),
    ),
  ];
  const first = entries[0];

  return {
    contents:
      first === undefined
        ? contents
        : [...contents, category("Names", hueOf(language, first.blockKind), named)],
    kind: "categoryToolbox",
  };
}
