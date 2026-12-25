import { rem } from "@mantine/core";
import { style } from "@vanilla-extract/css";
import { vars, workbench } from "../theme/theme.ts";
import { PHONE_QUERY } from "../theme/touch-targets.css.ts";
import { TOUCH_TARGET_PX } from "../workbench/sizes.ts";

/** The most of the inspector the steps take before they scroll, in pixels: enough steps to read a rule by, with the readouts under them still in reach. */
const LIST_PX = 280;
const FOCUS_RING_PX = 2;
/** How far an expression's row is set in from the statement it is part of, in pixels. */
const INDENT_PX = 12;

/** The list of a traced rule's steps, which takes the keyboard's focus as a whole. */
export const stepList = style({
  border: `${rem(1)} solid ${workbench.divider}`,
  borderRadius: vars.radius.sm,
  maxHeight: rem(LIST_PX),
  overflowY: "auto",
  selectors: {
    "&:focus-visible": {
      outline: `${rem(FOCUS_RING_PX)} solid ${vars.colors.primaryColors.filled}`,
    },
  },
});

/** A step of a traced rule: what the TypeScript shows for it and the value it gave. */
export const stepRow = style({
  alignItems: "baseline",
  cursor: "pointer",
  display: "flex",
  fontFamily: vars.fontFamilyMonospace,
  fontSize: vars.fontSizes.xs,
  gap: vars.spacing.xs,
  justifyContent: "space-between",
  overflowWrap: "anywhere",
  paddingBlock: rem(2),
  paddingInline: vars.spacing.xs,
  selectors: { '&[aria-selected="true"]': { backgroundColor: workbench.accentTint } },
  "@media": { [PHONE_QUERY]: { alignItems: "center", minHeight: rem(TOUCH_TARGET_PX) } },
});

/** An expression's step, set in under its statement. */
export const partRow = style({ paddingInlineStart: rem(INDENT_PX * 2) });

/** The value of a step, which keeps at most half of its row. */
export const stepValue = style({
  flex: "none",
  fontVariantNumeric: "tabular-nums",
  maxWidth: "50%",
  textAlign: "end",
});
