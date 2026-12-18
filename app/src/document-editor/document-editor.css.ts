import { rem } from "@mantine/core";
import { style } from "@vanilla-extract/css";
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
  backgroundColor: "light-dark(var(--mantine-color-gray-1), var(--mantine-color-dark-8))",
  borderRadius: vars.radius.md,
  padding: rem(TRACK_PADDING_PX),
});

/** One view's toggle: flat on the track while off, and raised (the segmented control's selected fill, with its text) while on. */
export const viewToggle = style({
  backgroundColor: "transparent",
  color: "light-dark(var(--mantine-color-gray-7), var(--mantine-color-dark-1))",
  fontWeight: 500,
  selectors: {
    '&[aria-pressed="true"]': {
      backgroundColor: "light-dark(var(--mantine-color-white), var(--mantine-color-dark-5))",
      color: "light-dark(var(--mantine-color-black), var(--mantine-color-white))",
    },
    '&[aria-pressed="false"]:hover': {
      color: "light-dark(var(--mantine-color-black), var(--mantine-color-white))",
    },
  },
});

/** The views side by side, each scrolling inside itself, with a separator between each two. */
export const paneRow = style({
  display: "flex",
  flex: 1,
  minHeight: 0,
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
