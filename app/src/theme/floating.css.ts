import { rem } from "@mantine/core";
import { style } from "@vanilla-extract/css";

/** The room Mantine keeps between a tooltip and the window's edge as it shifts one back into view, in pixels: Floating UI's padding for a tooltip. */
const EDGE_PX = 8;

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
