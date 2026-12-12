import type { MantineColorsTuple } from "@mantine/core";

/**
 * The colour data of the interface, kept apart from the theme so the build configuration can read the browser chrome colours without loading Mantine. Every other module takes its colours from the theme's CSS variables, never from these literals.
 */

/** The brand colour: a moss green, from the lightest shade to the darkest. Shade 7 is the light scheme's primary and passes AA against white; shade 4 is the dark scheme's primary. */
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

/** The colour the browser paints its own chrome in, per scheme: the activity bar's colour, so the title bar of an installed app continues the workbench. */
export const BROWSER_CHROME = { dark: "#111216", light: "#f1f3f5" } as const;
