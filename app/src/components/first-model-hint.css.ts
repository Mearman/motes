import { style } from "@vanilla-extract/css";
import { vars } from "../theme/theme.ts";

/** The hint above the blocks on a phone, whole: in a window too short for both, it scrolls away with the column that holds them. */
export const phoneHint = style({
  flex: "none",
  margin: vars.spacing.xs,
  marginBottom: 0,
});
