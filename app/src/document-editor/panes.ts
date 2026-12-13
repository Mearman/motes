import { PANES } from "./controller.ts";
import type { Pane } from "./controller.ts";

/** The least width a view of the document needs, in CSS pixels: 22rem at the browser's default 16px, room for a rule's blocks or eighty columns of code. */
export const PANE_MIN_PX = 352;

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
 * The views shown in an editor of a width: as many of the chosen views as fit side by side, dropping the least recently chosen, in the views' fixed order. At least one is always shown.
 * @param chosen - The views chosen, the least recently turned on first.
 * @param width - The editor's width in CSS pixels.
 * @returns The views shown, in their fixed order.
 */
export function shownPanes(chosen: readonly Pane[], width: number): readonly Pane[] {
  const fit = Math.max(1, Math.floor(width / PANE_MIN_PX));
  const kept = chosen.slice(-fit);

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
