import { style } from "@vanilla-extract/css";
import { vars } from "../theme/theme.ts";

/** The hint over the foot of the source on a phone, where the first blocks of a blank model leave the most room; it takes no height from the blocks, which a short window has none to spare of. */
export const phoneHint = style({
  bottom: vars.spacing.lg,
  insetInline: vars.spacing.lg,
  position: "absolute",
  zIndex: 1,
});
