import { rem } from "@mantine/core";
import { style } from "@vanilla-extract/css";
import { vars, workbench } from "../theme/theme.ts";

/** The Source panel, a container its header measures itself against. */
export const sourcePanel = style({ containerType: "inline-size" });

/** Header row of the Source panel, underlined with the pane divider. */
export const sourceHeader = style({
  borderBottom: `${rem(1)} solid ${workbench.divider}`,
  paddingBottom: vars.spacing.xs,
});
