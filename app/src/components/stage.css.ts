import { rem } from "@mantine/core";
import { style } from "@vanilla-extract/css";
import { vars, workbench } from "../theme/theme.ts";

/** The side of a legend swatch, in pixels. */
const SWATCH_PX = 12;
/** The rotation that turns a swatch with one square corner into an arrowhead pointing up and right, as a headed mark is drawn. */
const ARROW_TURN = "rotate(45deg)";

/** The positioned box that holds the cell canvas with the agent canvas laid exactly over it. */
export const pictureFrame = style({
  maxWidth: "100%",
  position: "relative",
});

/** The cell canvas: one canvas pixel per cell, scaled up without smoothing so cells stay crisp, on the stage's colour, which shows where the patches are hidden. */
export const pixelCanvas = style({
  backgroundColor: workbench.stage,
  border: `${rem(1)} solid ${workbench.divider}`,
  display: "block",
  height: "auto",
  imageRendering: "pixelated",
  maxHeight: "80vh",
  maxWidth: "100%",
  objectFit: "contain",
  width: "100%",
});

/** The agent canvas: covers the cell canvas's whole box and draws the picture's content box itself, so the two line up at any size; it lets the pointer through to the cells. */
export const agentCanvas = style({
  height: "100%",
  inset: 0,
  pointerEvents: "none",
  position: "absolute",
  width: "100%",
});

/** The plot's drawing, as wide as its panel. */
export const plotSvg = style({
  display: "block",
  height: "auto",
  width: "100%",
});

/** The plot's background and border, in the panel's colours. */
export const plotFrame = style({
  fill: workbench.panel,
  stroke: workbench.divider,
});

/** A legend swatch: a small square of a line's or a layer's colour. */
export const swatch = style({
  borderRadius: vars.radius.xs,
  display: "inline-block",
  flex: "none",
  height: rem(SWATCH_PX),
  width: rem(SWATCH_PX),
});

/** The swatch of the patches, outlined so a palette that starts at the panel's colour still shows its edge. */
export const cellsSwatch = style([swatch, { border: `${rem(1)} solid ${workbench.divider}` }]);

/** An agent's swatch, drawn as the world draws its mark: a dot with an outline over a halo. */
export const agentSwatch = style([
  swatch,
  {
    border: `${rem(1)} solid ${workbench.markOutline}`,
    borderRadius: "50%",
    boxShadow: `0 0 0 ${rem(1)} ${workbench.markHalo}`,
  },
]);

/** The swatch of a layer whose agents have a heading: a dot with one square corner, pointing as the arrows do. */
export const headedSwatch = style([
  agentSwatch,
  { borderRadius: "50% 0 50% 50%", transform: ARROW_TURN },
]);
