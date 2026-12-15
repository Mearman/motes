import { style } from "@vanilla-extract/css";

/** The media query that matches a browser drawing with the user's own system colours (Windows contrast themes, forced-colors emulation), which replaces every authored colour. */
const FORCED = "(forced-colors: active)";
/** The width of the lines that give a control its shape where its fill is gone, in pixels. */
const OUTLINE_PX = 2;
const HAIRLINE_PX = 1;
const TAB_UNDERLINE_PX = 3;

// A browser in forced-colors mode drops background colours, so a control drawn only by its fill loses its shape and its state. These classes, given to the Mantine components through the theme, add borders and fills in the system colours, which the user's theme keeps readable: a slider's track is outlined and its filled part is the highlight, a selected segment is outlined in the highlight, and a selected tab is underlined in it.

/** A slider's track. */
export const forcedTrack = style({
  "@media": { [FORCED]: { border: `${String(HAIRLINE_PX)}px solid CanvasText` } },
});

/** A slider's filled part. */
export const forcedBar = style({
  "@media": { [FORCED]: { backgroundColor: "Highlight", forcedColorAdjust: "none" } },
});

/** A slider's thumb. */
export const forcedThumb = style({
  "@media": {
    [FORCED]: { backgroundColor: "Canvas", border: `${String(OUTLINE_PX)}px solid Highlight` },
  },
});

/** The selected segment of a segmented control. */
export const forcedIndicator = style({
  "@media": {
    [FORCED]: { border: `${String(OUTLINE_PX)}px solid Highlight`, forcedColorAdjust: "none" },
  },
});

/** A tab: underlined while it is the selected one. */
export const forcedTab = style({
  selectors: {
    "&[data-active]": {
      "@media": { [FORCED]: { borderBottom: `${String(TAB_UNDERLINE_PX)}px solid Highlight` } },
    },
  },
});

/** A button that is a toggle, outlined in the highlight while it is pressed, since its tint is gone. */
export const forcedPressed = style({
  selectors: {
    '&[aria-pressed="true"]': {
      "@media": {
        [FORCED]: {
          outline: `${String(TAB_UNDERLINE_PX)}px solid Highlight`,
          outlineOffset: "-3px",
        },
      },
    },
  },
});
