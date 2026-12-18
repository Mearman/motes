import { DEFAULT_THEME, mergeMantineTheme } from "@mantine/core";
import { describe, expect, it } from "vitest";
import {
  PLOT_COMPACT_LINE_MIN_PX,
  PLOT_COMPACT_ROW_MIN_PX,
  PLOT_FOOTER_PX,
  PLOT_LABEL_FONT_PX,
  PLOT_LABEL_LINE_HEIGHT,
  PLOT_LABEL_LINE_PX,
  PLOT_LINE_MIN_PX,
  PLOT_ROW_MIN_PX,
  plotHeight,
} from "../src/components/plot-sizes.ts";
import { theme } from "../src/theme/theme.ts";

/** The browser's default root font size, in pixels, which a rem is at. */
const ROOT_PX = 16;
/** The theme the app runs with: Mantine's defaults under the app's own. */
const APP_THEME = mergeMantineTheme(DEFAULT_THEME, theme);
/** How many series a plot is measured with. */
const SERIES = 2;

describe("the metrics plot's sizes", () => {
  it("are the sizes of the theme's xs text, which every label of a plot is set in", () => {
    expect(APP_THEME.fontSizes.xs).toBe(
      `calc(${String(PLOT_LABEL_FONT_PX / ROOT_PX)}rem * var(--mantine-scale))`,
    );
    expect(APP_THEME.lineHeights.xs).toBe(String(PLOT_LABEL_LINE_HEIGHT));
  });

  it("give each series' line the height of its scale's two labels, so the least value never reaches the next series' name", () => {
    expect(PLOT_LINE_MIN_PX).toBe(PLOT_LABEL_LINE_PX * 2);
    expect(PLOT_ROW_MIN_PX).toBeGreaterThan(PLOT_LABEL_LINE_PX + PLOT_LINE_MIN_PX);
  });

  it("count every series' least compact height and the tick labels in the height of a plot", () => {
    expect(plotHeight(0)).toBe(PLOT_FOOTER_PX);
    expect(plotHeight(SERIES + 1) - plotHeight(SERIES)).toBeCloseTo(PLOT_COMPACT_ROW_MIN_PX);
    expect(PLOT_COMPACT_ROW_MIN_PX).toBeGreaterThan(PLOT_LABEL_LINE_PX + PLOT_COMPACT_LINE_MIN_PX);
    expect(PLOT_FOOTER_PX).toBeGreaterThan(PLOT_LABEL_LINE_PX);
  });
});
