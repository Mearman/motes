import { rem } from "@mantine/core";
import { style } from "@vanilla-extract/css";
import { vars, workbench } from "../theme/theme.ts";

const PAD_PX = 4;
/** The width the camera's tools take in the lower right corner of a world drawn in three dimensions, with the space either side of them, in pixels: three buttons of the least target size, which a finger's are drawn no wider than, the frame round them and the gap before them. */
const CAMERA_TOOLS_PX = 112;

/** What the keys do to the world that has the keyboard's focus, along its lower edge: it lets the pointer through to the cells. It sets no display, so an element that is hidden stays so. */
export const worldKeys = style({
  backgroundColor: workbench.surface,
  border: `${rem(1)} solid ${workbench.divider}`,
  borderRadius: vars.radius.sm,
  bottom: vars.spacing.xs,
  color: vars.colors.text,
  fontSize: vars.fontSizes.xs,
  insetInlineStart: vars.spacing.xs,
  marginInlineEnd: vars.spacing.xs,
  padding: `${rem(PAD_PX)} ${vars.spacing.xs}`,
  pointerEvents: "none",
  position: "absolute",
});

/** The same beside the camera's tools, which keep the lower right corner. */
export const worldKeysBesideTools = style([
  worldKeys,
  { maxWidth: `calc(100% - ${rem(CAMERA_TOOLS_PX)})` },
]);
