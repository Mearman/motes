import { rem } from "@mantine/core";
import { style } from "@vanilla-extract/css";
import { SELECTED_EDGE } from "../theme/controls.css.ts";
import { PHONE_QUERY } from "../theme/touch-targets.css.ts";
import { BLOCKS_PANE_MIN_PX } from "../workbench/sizes.ts";
import { vars, workbench } from "../theme/theme.ts";

/** The editor fills its box: the bar of view toggles above the views, measured by its own width. */
export const documentEditor = style({
  display: "flex",
  flex: 1,
  flexDirection: "column",
  gap: vars.spacing.xs,
  isolation: "isolate",
  minHeight: 0,
  minWidth: 0,
  // A phone's editor is never shorter than what it holds: see `paneRowForBlocks`.
  "@media": { [PHONE_QUERY]: { minHeight: "auto" } },
});

/** The bar above the views: the toggles, or the switcher when only one view fits. */
export const paneBar = style({
  alignItems: "center",
  display: "flex",
  flexWrap: "wrap",
  gap: vars.spacing.xs,
});

/** The padding of the track the view toggles sit on, in pixels: the segmented control's own. */
const TRACK_PADDING_PX = 4;

/** The track the view toggles sit on, drawn as the track of the switcher a narrower editor shows (a segmented control), so a selected view looks the same whichever of the two the width gives. */
export const viewToggles = style({
  backgroundColor: workbench.switchTrack,
  borderRadius: vars.radius.md,
  padding: rem(TRACK_PADDING_PX),
});

/** One view's toggle: flat on the track while off, and raised (the segmented control's selected fill and edge, with its text) while on. */
export const viewToggle = style({
  backgroundColor: "transparent",
  color: workbench.switchText,
  fontWeight: 500,
  selectors: {
    '&[aria-pressed="true"]': {
      backgroundColor: workbench.switchRaised,
      boxShadow: SELECTED_EDGE,
      color: workbench.switchTextOn,
    },
    '&[aria-pressed="false"]:hover': {
      color: workbench.switchTextOn,
    },
  },
});

/** The width of the source panel, in pixels, below which its header has no room for a button that cannot be pressed beside the one that runs the model and the control that picks the views. */
const SPLIT_HIDE_PX = 440;

/** The button that shows the blocks beside the code. */
export const splitButton = style({
  "@container": {
    [`(max-width: ${String(SPLIT_HIDE_PX)}px)`]: {
      selectors: { "&[data-disabled]": { display: "none" } },
    },
  },
});

/** The space above and below what a view says under itself, in pixels. */
const NOTE_PADDING_PX = 4;

/** The views side by side, each scrolling inside itself, with a separator between each two. */
export const paneRow = style({
  display: "flex",
  flex: 1,
  minHeight: 0,
});

/** The row of an editor whose blocks need height, beside {@link paneRow}. A phone has no panel to enlarge, so there the row keeps the blocks' height itself, whatever the header above it takes, and the page's column scrolls. The size containment keeps a long program out of the least height of everything around the row, which would otherwise grow to hold it whole instead of letting the code view scroll. */
export const paneRowForBlocks = style({
  "@media": { [PHONE_QUERY]: { contain: "size", minHeight: rem(BLOCKS_PANE_MIN_PX) } },
});

/** What a view says under itself, whole however long. */
export const paneNote = style({
  borderTop: `${rem(1)} solid ${workbench.divider}`,
  flex: "none",
  overflowWrap: "anywhere",
  paddingBlock: rem(NOTE_PADDING_PX),
  paddingInline: vars.spacing.xs,
});

/** One view's frame: its least width and a share of the width left over, both set where it is drawn. */
export const paneFrame = style({
  border: `${rem(1)} solid ${workbench.divider}`,
  borderRadius: vars.radius.md,
  display: "flex",
  flexDirection: "column",
  minHeight: 0,
  minWidth: 0,
  // Its own stacking context, so what a view draws in layers of its own (the blocks' toolbox and flyout) stays inside the frame and never covers the strip of the separator beside it that takes the pointer.
  isolation: "isolate",
  overflow: "clip",
});
