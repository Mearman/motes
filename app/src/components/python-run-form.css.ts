import { rem } from "@mantine/core";
import { style } from "@vanilla-extract/css";
import { vars, workbench } from "../theme/theme.ts";
import { PHONE_QUERY } from "../theme/touch-targets.css.ts";

/** The most a field takes, in pixels: its label and room to read a seed or a count of ticks. */
const FIELD_PX = 92;
/** The least a field is given, in pixels: its label and two digits, so the form is one row on a phone. */
const FIELD_MIN_PX = 72;
/** The least width of the row in pixels, inside the form's padding, that holds both fields and both buttons with their icons and words. */
const WIDE_ROW_PX = 500;
/** Under a row too narrow for every word: the buttons stand closer, the buttons are their words alone, the check button's the first of them, which its name and its tooltip spell out. */
const NARROW = `(max-width: ${String(WIDE_ROW_PX - 1)}px)`;
/** The space beside a narrow row's words, in pixels. */
const NARROW_PADDING_PX = 8;
/** The gap between a narrow row's controls, in pixels. */
const NARROW_GAP_PX = 4;
/** The class twice over, to outrank the rules of Mantine's own class whichever stylesheet loads last. */
const OUTRANK = "&&";

/** The form's two parts side by side, measured against its own container: what runs the program from a seed, and what checks it against the stage. */
export const pythonRow = style({
  alignItems: "flex-start",
  display: "flex",
  gap: vars.spacing.xs,
  "@container": { [NARROW]: { gap: rem(NARROW_GAP_PX) } },
});

/** The fields and the button they set the run of. It wraps for what a refused entry says on a line of its own. */
export const pythonRunPart = style({
  alignItems: "center",
  display: "flex",
  flex: "0 1 auto",
  flexWrap: "wrap",
  gap: vars.spacing.xs,
  minWidth: 0,
  "@container": { [NARROW]: { gap: rem(NARROW_GAP_PX) } },
});

/** The button that checks the program, set apart by a line from the fields, which it does not read: it runs at the stage's own seed and tick. */
export const pythonCheckPart = style({
  borderInlineStart: `${rem(1)} solid ${workbench.divider}`,
  flex: "none",
  marginInlineStart: "auto",
  paddingInlineStart: vars.spacing.xs,
  "@container": { [NARROW]: { paddingInlineStart: rem(NARROW_GAP_PX) } },
});

/** A field of the form, as wide as the row spares. */
export const pythonField = style({
  flex: `1 1 ${rem(FIELD_MIN_PX)}`,
  maxWidth: rem(FIELD_PX),
});

/** A button of the form. */
export const pythonButton = style({
  flex: "none",
  "@container": {
    [NARROW]: { selectors: { [OUTRANK]: { paddingInline: rem(NARROW_PADDING_PX) } } },
  },
});

/** What a button of the form draws beside its words, or the words past its first, only where the row is wide enough for them. */
export const wideOnly = style({ "@container": { [NARROW]: { display: "none" } } });

/** The icon and the words of a button. */
export const pythonLabel = style({
  alignItems: "center",
  display: "inline-flex",
  gap: vars.spacing.xs,
});

/** The padding of the form on a phone, in pixels: less than a wider window's, so the form's touch-target-high controls leave the program its room. */
const PHONE_PADDING_PX = 4;

/** Framed footer container holding the Python seed and ticks, what runs and checks the program, and the outcome. */
export const pythonPanel = style({
  backgroundColor: workbench.surfaceSubtle,
  border: `${rem(1)} solid ${workbench.divider}`,
  borderRadius: vars.radius.md,
  containerType: "inline-size",
  padding: vars.spacing.xs,
  "@media": { [PHONE_QUERY]: { padding: rem(PHONE_PADDING_PX) } },
});
