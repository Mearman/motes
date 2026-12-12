import { rem } from "@mantine/core";
import { style } from "@vanilla-extract/css";
import { vars, workbench } from "../../theme/theme.ts";

/** The share of the picture's width its height takes, so a box or a globe has room to turn. */
const ASPECT_PERCENT = 75;
/** The tallest the picture grows, as a share of the window's height. */
const MAX_HEIGHT_VH = 70;

/** The picture and everything drawn over it. */
export const stage = style({
  aspectRatio: `100 / ${String(ASPECT_PERCENT)}`,
  background: workbench.stage,
  border: `${rem(1)} solid ${workbench.divider}`,
  borderRadius: vars.radius.md,
  maxHeight: `${String(MAX_HEIGHT_VH)}vh`,
  overflow: "hidden",
  position: "relative",
  touchAction: "none",
  width: "100%",
});

/** The WebGL canvas, filling the stage. */
export const canvas = style({
  cursor: "grab",
  display: "block",
  height: "100%",
  outline: "none",
  selectors: {
    "&:active": { cursor: "grabbing" },
    "&:focus-visible": { boxShadow: `inset 0 0 0 ${rem(2)} ${vars.colors.primaryColors.filled}` },
  },
  width: "100%",
});

/** A gizmo axis label, placed over the canvas where the axis tip lands. */
export const gizmoLabel = style({
  color: workbench.quiet,
  fontFamily: vars.fontFamilyMonospace,
  fontSize: vars.fontSizes.xs,
  pointerEvents: "none",
  position: "absolute",
  transform: "translate(-50%, -50%)",
});

/** The readout of the cell or agent last picked, in the stage's top left corner. */
export const readout = style({
  background: workbench.panel,
  border: `${rem(1)} solid ${workbench.divider}`,
  borderRadius: vars.radius.sm,
  fontFamily: vars.fontFamilyMonospace,
  fontSize: vars.fontSizes.xs,
  left: vars.spacing.xs,
  maxWidth: "60%",
  padding: `${vars.spacing.xs} ${vars.spacing.sm}`,
  position: "absolute",
  top: vars.spacing.xs,
});

/** The counted work of the last frame, a quiet caption under the stage. */
export const work = style({
  color: workbench.quiet,
  fontFamily: vars.fontFamilyMonospace,
  fontSize: vars.fontSizes.xs,
});
