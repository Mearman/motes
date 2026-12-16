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

/** The width of a field of the Python run form in pixels: its label and the digits of the largest seed or count of ticks, so the form is one row on a phone. */
const PYTHON_FIELD_PX = 92;

/** A field of the Python run form. */
export const pythonField = style({ flex: "none", width: rem(PYTHON_FIELD_PX) });

/** Framed footer container holding Python seed/ticks controls and output. */
export const pythonPanel = style({
  backgroundColor: workbench.surfaceSubtle,
  border: `${rem(1)} solid ${workbench.divider}`,
  borderRadius: vars.radius.md,
  padding: vars.spacing.xs,
});
