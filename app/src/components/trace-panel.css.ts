import { rem } from "@mantine/core";
import { style } from "@vanilla-extract/css";
import { vars, workbench } from "../theme/theme.ts";
import { PHONE_QUERY } from "../theme/touch-targets.css.ts";
import { TOUCH_TARGET_PX } from "../workbench/sizes.ts";

/** The most of the inspector the steps take before they scroll, in pixels: enough steps to read a rule by, with the readouts under them still in reach. */
const LIST_PX = 280;
const FOCUS_RING_PX = 2;
/** The least height of the button that traces a rule, in pixels: an extra small button's. */
const BUTTON_PX = 30;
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

/** The class twice over, to outrank the rules of Mantine's own class whichever stylesheet loads last. */
const OUTRANK = "&&";

/** The space above and below its words, in pixels. */
const BUTTON_PADDING_PX = 4;

/** The button that traces a rule, as tall as its words take: they wrap in an inspector too narrow for them on one line. */
export const traceButton = style({
  selectors: {
    [OUTRANK]: { height: "auto", minHeight: rem(BUTTON_PX), paddingBlock: rem(BUTTON_PADDING_PX) },
  },
});

/** Its words. */
export const traceButtonLabel = style({
  selectors: { [OUTRANK]: { height: "auto", overflow: "visible", whiteSpace: "normal" } },
});

/** A step of a traced rule: what the source shows for it, and under it the value it gave, on a line of its own so neither is squeezed by the length of the other. */
export const stepRow = style({
  cursor: "pointer",
  display: "flex",
  flexDirection: "column",
  fontFamily: vars.fontFamilyMonospace,
  fontSize: vars.fontSizes.xs,
  overflowWrap: "anywhere",
  paddingBlock: rem(2),
  paddingInline: vars.spacing.xs,
  selectors: { '&[aria-selected="true"]': { backgroundColor: workbench.accentTint } },
  "@media": { [PHONE_QUERY]: { justifyContent: "center", minHeight: rem(TOUCH_TARGET_PX) } },
});

/** An expression's step, set in under its statement. */
export const partRow = style({ paddingInlineStart: rem(INDENT_PX * 2) });

/** The value of a step, on the line under it. */
export const stepValue = style({ fontVariantNumeric: "tabular-nums" });
