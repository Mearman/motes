import { globalStyle } from "@vanilla-extract/css";

/** The media query that matches a browser drawing with the user's own system colours (Windows contrast themes, forced-colors emulation), which replaces every authored colour. */
const FORCED = "(forced-colors: active)";
/** The width of the lines that give a control its shape where its fill is gone, in pixels. */
const OUTLINE_PX = 2;
const HAIRLINE_PX = 1;
const TAB_UNDERLINE_PX = 3;

/**
 * A browser in forced-colors mode drops background colours, so a control drawn only by its fill loses its shape and its state. These give those controls borders and fills in the system colours, which the user's theme keeps readable: a slider's track is outlined and its filled part is the highlight, a selected segment is outlined in the highlight, and a selected tab is underlined in it.
 */
globalStyle(".mantine-Slider-track::before", {
  "@media": {
    [FORCED]: { border: `${String(HAIRLINE_PX)}px solid CanvasText` },
  },
});
globalStyle(".mantine-Slider-bar", {
  "@media": {
    [FORCED]: { backgroundColor: "Highlight", forcedColorAdjust: "none" },
  },
});
globalStyle(".mantine-Slider-thumb", {
  "@media": {
    [FORCED]: { backgroundColor: "Canvas", border: `${String(OUTLINE_PX)}px solid Highlight` },
  },
});
globalStyle(".mantine-SegmentedControl-indicator", {
  "@media": {
    [FORCED]: { border: `${String(OUTLINE_PX)}px solid Highlight`, forcedColorAdjust: "none" },
  },
});
globalStyle(".mantine-Tabs-tab[data-active]", {
  "@media": {
    [FORCED]: { borderBottom: `${String(TAB_UNDERLINE_PX)}px solid Highlight` },
  },
});
globalStyle(".mantine-Button-root[data-variant='filled']", {
  "@media": {
    [FORCED]: { border: `${String(OUTLINE_PX)}px solid Highlight` },
  },
});
