import { style } from "@vanilla-extract/css";

/** What a field takes, on a line of its own under the row of controls the field is in: it comes after them whatever its place in the markup, takes the row's whole width and asks for none of its own, so it neither widens the row nor covers a control. The row wraps. */
export const refusal = style({
  flex: "none",
  minWidth: "100%",
  order: 1,
  width: 0,
});
