import { rem } from "@mantine/core";
import { style } from "@vanilla-extract/css";

/** The room Mantine keeps between a tooltip and the window's edge as it shifts one back into view, in pixels: Floating UI's padding for a tooltip. */
const EDGE_PX = 8;

/** The width of the line around the current item of a list or a menu, in pixels. */
const CURRENT_LINE_PX = 1;

/** The item of an open list or menu the keys or the pointer are on. The fill alone tells it from the others in the light scheme; the line in the colour of its words does in the dark one, where the fill is near the list's own background, and where the browser draws the user's own colours and no fill. */
export const CURRENT_ITEM = {
  backgroundColor: "var(--mantine-primary-color-filled)",
  color: "var(--mantine-color-white)",
  outline: `${rem(CURRENT_LINE_PX)} solid currentcolor`,
  outlineOffset: rem(-CURRENT_LINE_PX),
} as const;

/** An option of a select's list. */
export const option = style({ selectors: { "&&[data-combobox-selected]": CURRENT_ITEM } });

/** An action of the command palette. Mantine fades the description and the shortcut of the selected one, on its filled background, below the contrast words are read at. */
export const paletteAction = style({
  selectors: { "&&[data-selected]": { vars: { "--action-description-opacity": "1" } } },
});

/** An item of a menu. The one that has the keyboard's focus is marked, and the pointer gives it the focus, so an item the pointer was left on is not marked beside the one the keys have moved to. */
export const menuItem = style({
  selectors: {
    "&&:focus": CURRENT_ITEM,
    "&&:hover:not(:focus)": { backgroundColor: "transparent" },
  },
});

/** A tooltip as wide as its words, up to the window less the room kept at either edge, where they wrap: one longer than the window would otherwise run out of it and widen the page. */
export const tooltip = style({
  maxWidth: `calc(100vw - ${rem(EDGE_PX * 2)})`,
  overflowWrap: "anywhere",
  width: "max-content",
});

/** The words over a slider's thumb: over its middle where the slider is half way, and shifted towards the slider's middle as the thumb nears either end, by as much of their own width, so they never reach past the ends of the track, which may be the window's edge. */
export const sliderLabel = style({
  // Mantine gives the thumb its place along the track as a percentage, which `translate` takes of the words' own width.
  translate: "calc(50% - var(--slider-thumb-offset)) 0",
});

/** The words over the thumb of a slider with a track shorter than its words and with nothing but the window's edge past its end: they end at the thumb's middle wherever it is, so they reach over what stands before the slider and never past it. */
export const labelBefore = style({
  // The doubled class outranks the shift every slider's words are given.
  selectors: { "&&": { translate: "-50% 0" } },
});
