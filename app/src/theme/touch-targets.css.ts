import { rem } from "@mantine/core";
import { style } from "@vanilla-extract/css";
import { TOUCH_TARGET_PX } from "../workbench/sizes.ts";

/** A phone's width: Mantine's `sm` breakpoint, as the workbench's, below which every control is pressed with a finger. */
export const PHONE_QUERY = "screen and (max-width: 47.99em)";

const TARGET = rem(TOUCH_TARGET_PX);
/** The class twice over: these classes reach the page in a stylesheet that may load before Mantine's own, whose rules of one class set the same heights, so they outrank those rules by specificity rather than by order. */
const OUTRANK = "&&";

// On a phone every control a finger presses is at least a touch target high (WCAG 2.2's enhanced target size, 2.5.5, and Apple's guidance), and keeps its own width, so the rows of controls a phone lays out keep their order. These classes are given to the Mantine components through the theme, so every control of each kind grows the same way; a wider window keeps the compact sizes a pointer suits.

/** A control whose own height Mantine sets (a button, an icon button, a field, a navigation link): it grows to the target and centres what it holds. */
export const touchHeight = style({
  "@media": { [PHONE_QUERY]: { selectors: { [OUTRANK]: { minHeight: TARGET } } } },
});

/** A control drawn around its own content (a segment of a segmented control): it grows to the target and centres its content across it. */
export const touchRow = style({
  "@media": {
    [PHONE_QUERY]: {
      selectors: {
        [OUTRANK]: {
          alignItems: "center",
          display: "flex",
          justifyContent: "center",
          minHeight: TARGET,
        },
      },
    },
  },
});

/** A slider's track container, the band that takes a press: a touch target high, centred on the track and reaching past the slider's own box above and below it, so the slider takes no more room in its row. */
export const touchSlider = style({
  "@media": {
    [PHONE_QUERY]: {
      selectors: {
        [OUTRANK]: {
          height: TARGET,
          marginBlock: `calc((var(--slider-size) * 2 - ${TARGET}) / 2)`,
        },
      },
    },
  },
});
