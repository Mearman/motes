import type { BlockCategory } from "@mearman/motes/document";
import { hatStyle, hueStyle } from "./hue-style.ts";

/** The hue of each category of the block language, in degrees, after Scratch's: hats and declarations purple, control orange, motes blue, neighbours cyan, chance magenta, operators green, lists red, routines pink and metrics teal. Every block theme defines a style for every hue, so a block names its colour by category and a change of scheme recolours it. */
export const CATEGORY_HUES: Readonly<Record<BlockCategory, number>> = {
  "Agents and patches": 215,
  Control: 38,
  Lists: 10,
  Metrics: 165,
  Model: 265,
  Neighbours: 192,
  Operators: 135,
  Random: 300,
  Routines: 335,
};

/** The categories in the order the toolbox lists them. */
export const CATEGORY_ORDER: readonly BlockCategory[] = [
  "Model",
  "Control",
  "Agents and patches",
  "Neighbours",
  "Random",
  "Operators",
  "Lists",
  "Routines",
  "Metrics",
];

/**
 * The block and toolbox style of a category.
 * @param category - The category.
 * @returns The style's name.
 */
export function categoryStyle(category: BlockCategory): string {
  return hueStyle(CATEGORY_HUES[category]);
}

/**
 * The block style of a hat of a category, capped as Scratch caps the block that starts a script.
 * @param category - The category.
 * @returns The style's name.
 */
export function categoryHatStyle(category: BlockCategory): string {
  return hatStyle(CATEGORY_HUES[category]);
}

/** The name each category goes by in the toolbox, short enough for the toolbox's width: the motes category says what its blocks act on. */
export const CATEGORY_LABELS: Readonly<Record<BlockCategory, string>> = {
  "Agents and patches": "Motes",
  Control: "Control",
  Lists: "Lists",
  Metrics: "Metrics",
  Model: "Model",
  Neighbours: "Neighbours",
  Operators: "Operators",
  Random: "Random",
  Routines: "Routines",
};
