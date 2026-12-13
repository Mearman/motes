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

/** The views side by side, each scrolling inside itself, with a separator between each two. */
export const paneRow = style({
  display: "flex",
  flex: 1,
  minHeight: 0,
});

/** One view's frame, its width a share of the row's. */
export const paneFrame = style({
  border: `${rem(1)} solid ${workbench.divider}`,
  borderRadius: vars.radius.md,
  display: "flex",
  flexBasis: 0,
  flexDirection: "column",
  minHeight: 0,
  minWidth: 0,
  overflow: "clip",
});
