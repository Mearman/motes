import { rem } from "@mantine/core";
import { style } from "@vanilla-extract/css";
import { vars } from "../theme/theme.ts";

/** The width of a parameter's number field, in pixels: room for a value and its unit. */
const FIELD_PX = 112;

/** A parameter's exact value beside its name: narrow, with digits that line up. */
export const numberField = style({
  flex: `0 0 ${rem(FIELD_PX)}`,
  fontFamily: vars.fontFamilyMonospace,
  fontVariantNumeric: "tabular-nums",
});
