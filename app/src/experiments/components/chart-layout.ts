/** The height of a plot, in pixels, unless its rows need more. */
export const PLOT_HEIGHT = 240;
/** Room for the axis labels left, right, above and below the plot. */
export const LEFT = 64;
export const RIGHT = 16;
export const TOP = 16;
export const BOTTOM = 44;
/** The width to allow for a character of a label and the height for a line of them, in pixels: wider and taller than the label's type draws in any engine's font. */
export const CHARACTER_WIDTH = 8;
export const LINE_HEIGHT = 18;
/** Gridline fractions across the plot interior. */
const QUARTER = 0.25;
const HALF = 0.5;
const THREE_QUARTERS = 0.75;
export const GRID_FRACTIONS: readonly number[] = [QUARTER, HALF, THREE_QUARTERS];
/** The lowest a label sits below the plot, and the gap between a label and its mark. */
export const LABEL_GAP = 6;
export const AXIS_TITLE_GAP = 32;
/** How far below the plot the end labels of an axis sit. */
export const TICK_LABEL_DROP = 18;

/** The width a chart is drawn at until its card is measured. */
const UNMEASURED_WIDTH = 640;
/** The narrowest a chart is drawn: the room its labels take either side and as much again for the plot between them. */
export const LEAST_WIDTH = (LEFT + RIGHT) * 2;

/**
 * The width to draw a chart at, from its card's measured width. A card is measured narrower than its labels while a resized window is still being laid out, and a plot as wide as what is left would be of negative width; a drawing wider than its card is scaled into it by its view box.
 * @param measured - The card's width in pixels, 0 until it is measured.
 * @returns The width in pixels.
 */
export function drawnWidth(measured: number): number {
  return measured === 0 ? UNMEASURED_WIDTH : Math.max(measured, LEAST_WIDTH);
}

/** Where a chart's plot lies in its drawing, in pixels. */
export interface Plot {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

/**
 * The plot of a chart whose vertical axis is labelled on its left.
 * @param width - The width of the drawing in pixels.
 * @returns Where the plot lies.
 */
export function standardPlot(width: number): Plot {
  return { bottom: TOP + PLOT_HEIGHT, left: LEFT, right: width - RIGHT, top: TOP };
}
