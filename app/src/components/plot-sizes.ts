/** The size of every label of a metrics plot, in pixels: Mantine's `xs` text at the browser's default 16px root. */
export const PLOT_LABEL_FONT_PX = 12;
/** The line height of every label of a metrics plot: Mantine's `xs` line height, which `Text` of that size is set in. */
export const PLOT_LABEL_LINE_HEIGHT = 1.4;
/** The height of one line of a plot's labels, in pixels. */
export const PLOT_LABEL_LINE_PX = PLOT_LABEL_FONT_PX * PLOT_LABEL_LINE_HEIGHT;
/** The least height of a series' line, in pixels: its scale beside it holds the greatest value above the least, one line each, so a shorter line would draw the least value over the next series' name. */
export const PLOT_LINE_MIN_PX = PLOT_LABEL_LINE_PX * 2;
/** The gap under each series' plot, in pixels. */
export const PLOT_ROW_GAP_PX = 4;
/** The least height of one series' plot, in pixels: its name and value on one line above its line. */
export const PLOT_ROW_MIN_PX = PLOT_LABEL_LINE_PX + PLOT_LINE_MIN_PX + PLOT_ROW_GAP_PX;
/** The least height of a series' line in a compact plot, in pixels: no label is drawn beside it, so it is as short as a line is still read as one. */
export const PLOT_COMPACT_LINE_MIN_PX = 16;
/** The least height of one series' plot in a compact plot, in pixels: its name, scale and value on one line above its line. */
export const PLOT_COMPACT_ROW_MIN_PX =
  PLOT_LABEL_LINE_PX + PLOT_COMPACT_LINE_MIN_PX + PLOT_ROW_GAP_PX;
/** The space above the tick labels under the plots and above the legend, in pixels. */
export const PLOT_FOOTER_GAP_PX = 4;
/** The height under the series' plots, in pixels: the tick labels, and the gap above the legend, which a compact plot leaves empty. */
export const PLOT_FOOTER_PX = PLOT_FOOTER_GAP_PX + PLOT_LABEL_LINE_PX + PLOT_FOOTER_GAP_PX;
/** The rule above the stage's plot, in pixels. */
export const STAGE_PLOT_RULE_PX = 1;
/** The space between the rule above the stage's plot and the plot, in pixels. */
export const STAGE_PLOT_GAP_PX = 10;
/** What the stage draws around its plot above it, in pixels, which the plot's own height does not count. */
export const STAGE_PLOT_CHROME_PX = STAGE_PLOT_RULE_PX + STAGE_PLOT_GAP_PX;

/**
 * The least height in pixels a compact plot of some series needs to draw every label whole, so a place with a limited height, as the stage, can tell whether the whole plot fits before it draws any.
 * @param series - How many series are plotted.
 * @returns The height, in pixels.
 */
export function plotHeight(series: number): number {
  return series * PLOT_COMPACT_ROW_MIN_PX + PLOT_FOOTER_PX;
}
