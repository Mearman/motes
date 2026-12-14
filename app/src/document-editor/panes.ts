import { BLOCKS_VIEW_MIN_PX } from "../workbench/sizes.ts";
import { PANES } from "./controller.ts";
import type { Pane } from "./controller.ts";

/** The least width a code view needs, in CSS pixels: 22rem at the browser's default 16px, room for most lines of a model. */
const CODE_MIN_PX = 352;

/** The least width each view needs, in CSS pixels: the blocks their toolbox and the least area the first statements show whole in, the code its lines. */
export const PANE_MIN_PX: Readonly<Record<Pane, number>> = {
  blocks: BLOCKS_VIEW_MIN_PX,
  python: CODE_MIN_PX,
  typescript: CODE_MIN_PX,
};

/** The letter of each view in a share link's `o` key, in the views' fixed order. */
const LETTERS: Readonly<Record<Pane, string>> = { blocks: "b", python: "p", typescript: "t" };

/**
 * Turns a view on or off. Turning one on puts it last, as the most recently chosen; the last view shown cannot be turned off.
 * @param chosen - The views chosen, the least recently turned on first.
 * @param pane - The view toggled.
 * @returns The views chosen after the toggle.
 */
export function togglePane(chosen: readonly Pane[], pane: Pane): readonly Pane[] {
  if (!chosen.includes(pane)) {
    return [...chosen, pane];
  }

  return chosen.length > 1 ? chosen.filter((shown) => shown !== pane) : chosen;
}

/**
 * The views shown in an editor of a width: the most recently chosen view, and before it as many of the others, most recent first, as fit beside it at their least widths. At least one is always shown; they are shown in the views' fixed order.
 * @param chosen - The views chosen, the least recently turned on first.
 * @param width - The editor's width in CSS pixels.
 * @returns The views shown, in their fixed order.
 */
export function shownPanes(chosen: readonly Pane[], width: number): readonly Pane[] {
  const kept: Pane[] = [];
  let used = 0;
  for (const pane of chosen.toReversed()) {
    if (kept.length > 0 && used + PANE_MIN_PX[pane] > width) {
      break;
    }
    kept.push(pane);
    used += PANE_MIN_PX[pane];
  }

  return PANES.filter((pane) => kept.includes(pane));
}

/**
 * The views as a share link's `o` key.
 * @param panes - The views.
 * @returns Their letters in the fixed order.
 */
export function paneLetters(panes: readonly Pane[]): string {
  return PANES.filter((pane) => panes.includes(pane))
    .map((pane) => LETTERS[pane])
    .join("");
}

/**
 * The views a share link's `o` key names.
 * @param letters - The key's letters.
 * @returns The views, in the fixed order.
 */
export function panesOfLetters(letters: string): readonly Pane[] {
  return PANES.filter((pane) => letters.includes(LETTERS[pane]));
}
