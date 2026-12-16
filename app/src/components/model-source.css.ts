import { rem } from "@mantine/core";
import { globalStyle, style } from "@vanilla-extract/css";
import { vars, workbench } from "../theme/theme.ts";

/** The Source panel's width in pixels below which its header keeps to one row by showing its title and its Run button's word only to assistive technology. */
const COMPACT_HEADER_PX = 520;
const COMPACT_RUN_PAD_PX = 6;
const COMPACT = `(max-width: ${String(COMPACT_HEADER_PX)}px)`;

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

/** A part of the header that is read by assistive technology but not drawn in a narrow panel. */
export const compactHidden = style({
  "@container": {
    [COMPACT]: {
      clipPath: "inset(50%)",
      height: 1,
      overflow: "hidden",
      position: "absolute",
      whiteSpace: "nowrap",
      width: 1,
    },
  },
});

/** Run/Stop button tightens its padding and removes the left-icon gap when its word is hidden at narrow widths. */
export const sourceRunButton = style({
  "@container": {
    [COMPACT]: {
      paddingInline: rem(COMPACT_RUN_PAD_PX),
    },
  },
});

globalStyle(`${sourceRunButton} .mantine-Button-section`, {
  "@container": {
    [COMPACT]: {
      marginInline: 0,
    },
  },
});
