import { style } from "@vanilla-extract/css";
import { vars } from "../theme/theme.ts";

/** The hint above the blocks on a phone. A window too short for both scrolls the hint in its share of the source rather than leave the blocks no room. */
export const phoneHint = style({
  flex: "none",
  margin: vars.spacing.xs,
  marginBottom: 0,
  maxHeight: "40%",
  overflow: "auto",
});
