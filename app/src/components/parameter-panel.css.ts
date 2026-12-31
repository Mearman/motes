import { rem } from "@mantine/core";
import { style } from "@vanilla-extract/css";
import { SLIDER_THUMB_PX, vars, workbench } from "../theme/theme.ts";

/** The width of a parameter's number field, in pixels: room for a value and its unit. */
const FIELD_PX = 84;
/** The least width of a parameter's number field, in pixels, which it narrows to when its name's longest word needs the room: room for a short value. */
const FIELD_MIN_PX = 56;
/** The diameter of the modified parameter indicator dot, in pixels. */
const MODIFIED_DOT_PX = 6;
const DOT_GAP_PX = 6;
/** Font size of the subtle logarithmic scale tag, in pixels. */
const LOG_TAG_PX = 10;
const TAG_PAD_PX = 4;

/** Header row above parameters shown when at least one parameter differs from its model default. */
export const panelHeader = style({
  alignItems: "center",
  display: "flex",
  flexWrap: "wrap",
  gap: vars.spacing.xs,
  justifyContent: "space-between",
});

/** Quiet indicator dot displayed beside parameters that differ from their model defaults. */
export const modifiedDot = style({
  backgroundColor: vars.colors.primaryColors.filled,
  borderRadius: "50%",
  display: "inline-block",
  flex: "none",
  height: rem(MODIFIED_DOT_PX),
  marginInlineEnd: rem(DOT_GAP_PX),
  verticalAlign: "middle",
  width: rem(MODIFIED_DOT_PX),
});

/** Quiet micro-badge noting a logarithmic slider scale. */
export const logTag = style({
  backgroundColor: workbench.surfaceSubtle,
  border: `${rem(1)} solid ${workbench.borderSubtle}`,
  borderRadius: vars.radius.xs,
  color: workbench.quiet,
  fontFamily: vars.fontFamilyMonospace,
  fontSize: rem(LOG_TAG_PX),
  lineHeight: 1.3,
  padding: `0 ${rem(TAG_PAD_PX)}`,
});

/** Tighter accordion padding inside narrow side panels (down to 208px) so parameter names stay beside fields. */
export const accordionControl = style({
  paddingInline: vars.spacing.xs,
});

export const accordionPanel = style({
  padding: vars.spacing.xs,
});

/** The width of the parameter list, in pixels, below which every value sits under its name instead of beside it: room for the longest word of a name, the value field and the reset button on one row. One width decides the whole list, so no row differs from its neighbours. */
const STACKED_BELOW_PX = 232;
const NAME_GAP_PX = 8;

/** The list of a panel's parameters: the container whose width decides how each row is laid out. */
export const parameterList = style({ containerName: "parameters", containerType: "inline-size" });

/** A parameter's name, its value field and its reset button: one row where the list is wide, the name above the rest where it is narrow. */
export const parameterRow = style({
  alignItems: "center",
  display: "flex",
  // It wraps in a wide list too, for what a refused entry says on a line of its own; the name asks for no width there, so nothing else wraps.
  flexWrap: "wrap",
  gap: rem(NAME_GAP_PX),
});

/** A parameter's name beside its value, taking the rest of the row and breaking between its words, and inside a word only where one is wider than the room; the whole row under the narrow list's width, which puts the value on the line below. */
export const parameterLabel = style({
  flex: "1 1 0",
  minWidth: 0,
  overflowWrap: "anywhere",
  "@container": {
    [`parameters (max-width: ${String(STACKED_BELOW_PX)}px)`]: { flexBasis: "100%" },
  },
});

/** A parameter's exact value beside its name: narrow, with digits that line up, narrowing further when the name's longest word needs the room. */
export const numberField = style({
  flex: `0 1 ${rem(FIELD_PX)}`,
  minWidth: rem(FIELD_MIN_PX),
  fontFamily: vars.fontFamilyMonospace,
  fontVariantNumeric: "tabular-nums",
});

/** The room between a parameter's parts, in pixels. */
export const PARAMETER_GAP_PX = 2;
/** How far the focus ring reaches past what it is drawn round, in pixels: Mantine's outline of 2 pixels, 2 pixels off the element. */
const FOCUS_RING_PX = 4;

/** A parameter's slider, kept far enough from what stands above and below it that neither the thumb, which is taller than the band that holds the track, nor the ring round it lies over their words. */
export const parameterSlider = style({
  marginBlock: `calc((${rem(SLIDER_THUMB_PX)} - var(--slider-size) * 2) / 2 + ${rem(FOCUS_RING_PX - PARAMETER_GAP_PX)})`,
});
