import type { MantineColorsTuple } from "@mantine/core";

/**
 * The colour data of the interface, kept apart from the theme so the build configuration can read the browser chrome colours without loading Mantine. Every other module takes its colours from the theme's CSS variables, never from these literals.
 */

/** The brand colour: a moss green, from the lightest shade to the darkest. Shade 7 is the primary in both schemes: white text on it passes AA. */
export const moss: MantineColorsTuple = [
  "#e8f8f0",
  "#d3efe1",
  "#a6dec3",
  "#75cca2",
  "#4dbd87",
  "#33b376",
  "#22a86b",
  "#0f7a4d",
  "#0b6b43",
  "#035c38",
];

/** A cool charcoal for the dark scheme, as Mantine's `dark` scale: 0 is body text, 2 dimmed text, 4 borders, 6 inputs, 7 the body, 8 and 9 the chrome around it. */
export const charcoal: MantineColorsTuple = [
  "#dfe3ea",
  "#b9bfca",
  "#9aa1ae",
  "#6c7381",
  "#41464f",
  "#30343c",
  "#272a31",
  "#1e2026",
  "#17191e",
  "#111216",
];

/** Pure white surface used for light-mode cards and workspaces, kept here so all colour literals live in the theme. */
export const PURE_WHITE = "#ffffff";

/** Subtle primary tint for highlighting active rows, varied parameters, and selected cards in each scheme. */
export const ACCENT_TINT = {
  dark: "rgb(51 179 118 / 12%)",
  light: "#e8f8f0",
} as const;

/** The icons drawn on a block, a warning's triangle and a comment's disc, each the fill of its shape and the mark on it: light, as the blocks' words are, so each stands out from a block of any colour in either scheme. */
export const BLOCK_ICONS = {
  comment: { fill: PURE_WHITE, mark: "#25262b" },
  warning: { fill: "#ffd43b", mark: "#2b1d00" },
} as const;

/** The words and icon of a warning on a yellow notice's tint in the light scheme: a brown dark enough to be read there, which no shade of Mantine's yellow is. */
export const WARNING_TEXT = "#8a4b00";

/** The fill behind a passage of code a search found or a problem is about, in the dark scheme: the brown of a warning, dark enough that code in every colour is read on it. */
export const DARK_CODE_MARK = "#453510";

/** The colour the browser paints its own chrome in, per scheme: the activity bar's colour, so the title bar of an installed app continues the workbench. */
export const BROWSER_CHROME = { dark: "#111216", light: "#f1f3f5" } as const;

/** The halo under and the outline over an agent's mark on the world, per scheme: a light halo and a dark outline keep a mark apart from any patch palette, and the dark scheme's halo is dimmer so marks do not glare on its stage. */
export const MARK_COLOURS = {
  dark: { halo: "rgb(255 255 255 / 60%)", outline: "rgb(0 0 0 / 90%)" },
  light: { halo: "rgb(255 255 255 / 75%)", outline: "rgb(0 0 0 / 90%)" },
} as const;
