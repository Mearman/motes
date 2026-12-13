import { rem } from "@mantine/core";
import { style } from "@vanilla-extract/css";
import { vars } from "../theme/theme.ts";

/** The width of a parameter's number field, in pixels: room for a value and its unit. */
const FIELD_PX = 84;
/** The least width of a parameter's number field, in pixels, which it narrows to when its name's longest word needs the room: room for a short value. */
const FIELD_MIN_PX = 56;

/** A parameter's name beside its value: the rest of the row, and never narrower than its longest word, so a word wraps whole rather than breaking inside. */
export const parameterLabel = style({
  flex: "1 1 0",
  minWidth: "min-content",
});

/** A parameter's exact value beside its name: narrow, with digits that line up, narrowing further when the name's longest word needs the room. */
export const numberField = style({
  flex: `0 1 ${rem(FIELD_PX)}`,
  minWidth: rem(FIELD_MIN_PX),
  fontFamily: vars.fontFamilyMonospace,
  fontVariantNumeric: "tabular-nums",
});
