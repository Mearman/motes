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

const READOUT_PAD_PX = 4;

/** The readout of the cell or agent last picked, in the stage's top left corner. */
export const readout = style({
  alignItems: "center",
  background: workbench.surface,
  border: `${rem(1)} solid ${workbench.divider}`,
  borderRadius: vars.radius.md,
  boxShadow: vars.shadows.sm,
  display: "flex",
  fontFamily: vars.fontFamilyMonospace,
  fontSize: vars.fontSizes.xs,
  gap: vars.spacing.xs,
  left: vars.spacing.xs,
  maxWidth: "70%",
  padding: `${rem(READOUT_PAD_PX)} ${vars.spacing.xs}`,
  position: "absolute",
  top: vars.spacing.xs,
});

const CAMERA_HIDE_H_PX = 140;
const CAMERA_HIDE_W_PX = 180;

/** Floating camera controls overlaid in the bottom-right corner of the 3D stage. */
export const cameraTools = style({
  "@container": {
    [`(max-height: ${String(CAMERA_HIDE_H_PX)}px)`]: { display: "none" },
    [`(max-width: ${String(CAMERA_HIDE_W_PX)}px)`]: { display: "none" },
  },
  alignItems: "center",
  background: workbench.surface,
  border: `${rem(1)} solid ${workbench.divider}`,
  borderRadius: vars.radius.md,
  bottom: vars.spacing.xs,
  boxShadow: vars.shadows.sm,
  display: "flex",
  gap: rem(2),
  padding: rem(2),
  position: "absolute",
  right: vars.spacing.xs,
});
