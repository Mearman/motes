import { rem } from "@mantine/core";
import { style } from "@vanilla-extract/css";
import { vars, workbench } from "../../theme/theme.ts";

/** Card framing the hierarchical topopolis segment controls inside the layers panel. */
export const panel = style({
  background: workbench.panel,
  border: `${rem(1)} solid ${workbench.divider}`,
  borderRadius: vars.radius.sm,
  padding: vars.spacing.xs,
});
