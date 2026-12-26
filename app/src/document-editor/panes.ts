import { BLOCKS_VIEW_MIN_PX, CODE_VIEW_MIN_PX } from "../workbench/sizes.ts";
import { PANES } from "./controller.ts";
import type { Pane } from "./controller.ts";
import type { Grow, MakeRoom } from "./grow.ts";

/** The least width each view needs, in CSS pixels: the blocks their toolbox and the least area the first statements show whole in, the code its lines. */
export const PANE_MIN_PX: Readonly<Record<Pane, number>> = {
  blocks: BLOCKS_VIEW_MIN_PX,
  python: CODE_VIEW_MIN_PX,
  typescript: CODE_VIEW_MIN_PX,
};

const [narrowest = 0, nextNarrowest = 0] = PANES.map((pane) => PANE_MIN_PX[pane]).toSorted(
  (left, right) => left - right,
);

/** The least width at which any two views fit side by side, in CSS pixels. */
export const MIN_TWO_PANES_PX = narrowest + nextNarrowest;

/**
 * The views shown when there is not the height for the blocks: the views that fit without the blocks, or, when the blocks were the only view, the code view chosen most recently, the TypeScript before any was chosen.
 * @param shown - The views shown at the editor's width, in their fixed order.
 * @param chosen - The views chosen, the least recently turned on first.
 * @returns The views shown, in their fixed order.
 */
export function withoutBlocks(shown: readonly Pane[], chosen: readonly Pane[]): readonly Pane[] {
  const code = shown.filter((pane) => pane !== "blocks");
  if (code.length > 0) {
    return code;
  }

  return [chosen.toReversed().find((pane) => pane !== "blocks") ?? "typescript"];
}

/**
 * Whether an editor of a width can show more than one view side by side.
 * @param width - The editor's width in CSS pixels.
 * @returns Whether at least the two narrowest views fit together.
 */
export function fitsMultiplePanes(width: number): boolean {
  return width >= MIN_TWO_PANES_PX;
}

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
 * Brings a view to the front as the most recently chosen, keeping the other chosen views behind it so widening the editor can show them again.
 * @param chosen - The views chosen, the least recently turned on first.
 * @param pane - The view picked.
 * @returns The views chosen with `pane` last.
 */
export function pickPane(chosen: readonly Pane[], pane: Pane): readonly Pane[] {
  return [...chosen.filter((other) => other !== pane), pane];
}

/**
 * Toggles a view from the views currently shown: turning off a shown view keeps only the remaining shown views (never turning off the last shown view or reopening views that were hidden for want of width), and turning on an unshown view appends it to the currently shown views in their recency order so widening the editor can still reveal a view it displaced.
 * @param chosen - The views chosen, the least recently turned on first.
 * @param shown - The views currently shown.
 * @param pane - The view toggled.
 * @returns The views chosen after the toggle.
 */
export function toggleShownPane(
  chosen: readonly Pane[],
  shown: readonly Pane[],
  pane: Pane,
): readonly Pane[] {
  const visible = chosen.filter((other) => shown.includes(other));
  if (shown.includes(pane)) {
    return visible.length > 1 ? visible.filter((other) => other !== pane) : chosen;
  }

  return [...visible, pane];
}

/**
 * The views shown in an editor of a width: the most recently chosen view, and before it as many of the others, most recent first, as fit beside it at their least widths (skipping any earlier view that is too wide while still checking whether narrower earlier views fit). At least one is always shown; they are shown in the views' fixed order.
 * @param chosen - The views chosen, the least recently turned on first.
 * @param width - The editor's width in CSS pixels.
 * @returns The views shown, in their fixed order.
 */
export function shownPanes(chosen: readonly Pane[], width: number): readonly Pane[] {
  const kept: Pane[] = [];
  let used = 0;
  for (const pane of chosen.toReversed()) {
    if (kept.length > 0 && used + PANE_MIN_PX[pane] > width) {
      continue;
    }
    kept.push(pane);
    used += PANE_MIN_PX[pane];
  }

  return PANES.filter((pane) => kept.includes(pane));
}

/**
 * The currently shown views that turning an unshown view on would hide at the editor's width, in their fixed order; empty when the view is already shown or fits alongside them.
 * @param chosen - The views chosen, the least recently turned on first.
 * @param shown - The views currently shown.
 * @param pane - The view considered.
 * @param width - The editor's width in CSS pixels.
 * @returns The shown views that would be displaced.
 */
export function replacedByToggle(
  chosen: readonly Pane[],
  shown: readonly Pane[],
  pane: Pane,
  width: number,
): readonly Pane[] {
  if (shown.includes(pane)) {
    return [];
  }
  const next = shownPanes(toggleShownPane(chosen, shown, pane), width);

  return shown.filter((other) => !next.includes(other));
}

/** What turning on a view that is not shown takes: nothing more, widening the editor by some pixels its place can give, or a choice, since a view shown would otherwise have to make way for it. */
export type TurningOn =
  | { readonly kind: "fits" }
  | { readonly kind: "widen"; readonly pixels: number }
  | { readonly kind: "choose"; readonly replaced: readonly Pane[]; readonly lacking: number };

/** Where a view is turned on: the views chosen and shown, and the width the editor has and can be given. */
export interface Fitting {
  /** The views chosen, the least recently turned on first. */
  readonly chosen: readonly Pane[];
  /** The views currently shown. */
  readonly shown: readonly Pane[];
  /** The editor's width in CSS pixels. */
  readonly width: number;
  /** How many pixels wider the editor's place can be made at once. */
  readonly room: number;
}

/**
 * What turning on a view takes: it fits beside the views shown at the editor's width, or it fits once the editor is widened by what its place can give, or it fits only in place of views shown, which is never done without asking.
 * @param fitting - The views chosen and shown, and the editor's width and room.
 * @param pane - The view turned on, which is not shown.
 * @returns What it takes; `lacking` is the width the editor needs beyond its own for every view shown and the new one.
 */
export function turningOn(fitting: Fitting, pane: Pane): TurningOn {
  const { chosen, room, shown, width } = fitting;
  const replaced = replacedByToggle(chosen, shown, pane, width);
  if (replaced.length === 0) {
    return { kind: "fits" };
  }
  const needed = [...shown, pane].reduce((sum, each) => sum + PANE_MIN_PX[each], 0);
  const lacking = Math.ceil(needed - width);

  return lacking <= room
    ? { kind: "widen", pixels: lacking }
    : { kind: "choose", lacking, replaced };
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

/** The ways the palette offers to lay out the source's views: the blocks alone, one code view alone, or the blocks beside one code view. */
export type ViewsAsked = "blocks" | "code" | "split";

/**
 * The views a command that lays the source out asks for. The code view is the one chosen most recently, the TypeScript before any was, so the command keeps the language the user is reading; where the blocks are asked for beside it they are chosen last, so an editor too narrow for both keeps them.
 * @param asked - How the source is to be laid out.
 * @param chosen - The views chosen, the least recently turned on first.
 * @returns The views to choose, the least recently turned on first.
 */
export function viewsFor(asked: ViewsAsked, chosen: readonly Pane[]): readonly Pane[] {
  const code = chosen.toReversed().find((pane) => pane !== "blocks") ?? "typescript";
  switch (asked) {
    case "blocks":
      return ["blocks"];
    case "code":
      return [code];
    case "split":
      return [code, "blocks"];
    default:
      throw new Error(`Unknown layout ${JSON.stringify(asked satisfies never)}`);
  }
}

/** What laying the views out takes: the editor already has the width, or its place can be widened by some pixels, or a change to the page is made to widen it, or no change gives it the width and the views shown are the ones that fit. */
export type RoomFor =
  | { readonly kind: "fits" }
  | { readonly change: MakeRoom; readonly kind: "make"; readonly pixels: number }
  | { readonly kind: "narrow" }
  | { readonly kind: "widen"; readonly pixels: number };

/**
 * The first of the changes offered that widens the editor's place far enough.
 * @param grow - How the editor's place can be made wider; undefined where its width is fixed.
 * @param lacking - How many pixels wider the editor must be.
 * @returns The change, or undefined when none reaches.
 */
export function changeFor(grow: Grow | undefined, lacking: number): MakeRoom | undefined {
  return grow?.changes.find((change) => lacking <= change.room);
}

/**
 * What it takes for the views asked for to be shown side by side at their least widths.
 * @param wanted - The views, which need room only when there are two or more.
 * @param width - The editor's width in CSS pixels.
 * @param grow - How the editor's place can be made wider; undefined where its width is fixed.
 * @returns The change that makes room, or that none does.
 */
export function roomFor(wanted: readonly Pane[], width: number, grow: Grow | undefined): RoomFor {
  // A view alone is shown at any width, narrower than its least too, so only views side by side ask for room.
  const lacking = Math.ceil(wanted.reduce((sum, pane) => sum + PANE_MIN_PX[pane], 0) - width);
  if (wanted.length < 2 || lacking <= 0) {
    return { kind: "fits" };
  }
  if (grow !== undefined && lacking <= grow.room) {
    return { kind: "widen", pixels: lacking };
  }
  const change = changeFor(grow, lacking);

  return change === undefined ? { kind: "narrow" } : { change, kind: "make", pixels: lacking };
}
