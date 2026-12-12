import { em, rem } from "@mantine/core";
import { globalStyle, style } from "@vanilla-extract/css";
import { vars, workbench } from "../../theme/theme.ts";

/** The least width of the settings column and of a chart, in pixels. */
const SETTINGS_MIN_PX = 288;
const SETTINGS_MAX_PX = 416;
const CHART_MIN_PX = 352;
/** The width from which the settings sit beside the results, in pixels. */
const TWO_COLUMNS_PX = 960;
/** The size of the text in a chart, in pixels of its drawing. */
const CHART_TEXT_PX = 13;

/** An experiment page: the settings beside the results on a wide pane, above them on a narrow one. */
export const layout = style({
  display: "grid",
  gap: vars.spacing.md,
  gridTemplateColumns: "minmax(0, 1fr)",
  "@container": {
    [`(min-width: ${em(TWO_COLUMNS_PX)})`]: {
      alignItems: "start",
      gridTemplateColumns: `minmax(${rem(SETTINGS_MIN_PX)}, ${rem(SETTINGS_MAX_PX)}) minmax(0, 1fr)`,
    },
  },
});

/** The container the layout measures: the experiment page's own width, which the workbench's panels change. */
export const container = style({ containerType: "inline-size" });

/** The settings, a column of panels. */
export const form = style({
  display: "flex",
  flexDirection: "column",
  gap: vars.spacing.md,
  minWidth: 0,
});

/** The results, a column of panels and charts. */
export const results = style([form]);

/** A panel of settings or results: its title and fields spaced evenly. */
export const panel = style({
  display: "flex",
  flexDirection: "column",
  gap: vars.spacing.sm,
  minWidth: 0,
  padding: vars.spacing.md,
});

/** A group of related fields inside a panel. */
export const row = style({
  display: "flex",
  flexDirection: "column",
  gap: vars.spacing.xs,
  minWidth: 0,
});

/** The charts, as many to a row as fit. */
export const chartGrid = style({
  display: "grid",
  gap: vars.spacing.md,
  gridTemplateColumns: `repeat(auto-fit, minmax(min(100%, ${rem(CHART_MIN_PX)}), 1fr))`,
});

/** A chart with its caption and data table. */
export const chart = style({ margin: 0, minWidth: 0 });

/** A chart's drawing, scaling with its column. */
export const chartSvg = style({
  display: "block",
  height: "auto",
  overflow: "visible",
  width: "100%",
});

/** A chart's labels and ticks. */
export const chartText = style({ fill: vars.colors.text, fontSize: CHART_TEXT_PX });

/** The plotting area of a chart. */
export const plotFrame = style({ fill: workbench.stage, stroke: workbench.divider });

/** An axis. */
export const axisLine = style({ stroke: workbench.divider });

/** A series drawn as a line. */
export const seriesLine = style({
  fill: "none",
  stroke: vars.colors.primaryColors.filled,
  strokeWidth: 2,
});

/** A point of a series or of the Pareto front; its outline thickens while its link is focused. */
export const mark = style({
  fill: vars.colors.primaryColors.filled,
  stroke: vars.colors.text,
  strokeWidth: 1,
  selectors: { "a:focus-visible &": { strokeWidth: 3 } },
});

/** A dominated point: an empty ring, quieter than the front. */
export const dominatedMark = style({
  fill: "none",
  stroke: vars.colors.dimmed,
  strokeWidth: 1.5,
});

/** A candidate's line across the parallel axes. */
export const parallelLine = style({
  fill: "none",
  opacity: 0.6,
  stroke: vars.colors.dimmed,
  strokeWidth: 1,
  selectors: {
    "&[data-front]": { opacity: 1, stroke: vars.colors.primaryColors.filled, strokeWidth: 2.5 },
    "&[data-infeasible]": { strokeDasharray: "4 3" },
  },
});

/** A bar of a sensitivity chart. */
export const bar = style({ fill: vars.colors.primaryColors.filled });

/** A bar's spread. */
export const whisker = style({ stroke: vars.colors.text, strokeWidth: 2 });

/** The command line equivalent, wrapping anywhere so a long command never widens the page. */
export const command = style({
  overflowWrap: "anywhere",
  whiteSpace: "pre-wrap",
});

/** A table of numbers: digits that line up down its columns, and cells that never wrap. */
export const numericTable = style({ fontVariantNumeric: "tabular-nums" });
globalStyle(`${numericTable} :is(th, td)`, { whiteSpace: "nowrap" });

/** A row of the run table on the Pareto front. */
export const frontRow = style({ fontWeight: 600 });

/** The native file picker, its button drawn like the theme's default buttons. */
export const fileInput = style({
  fontSize: vars.fontSizes.sm,
  maxWidth: "100%",
  selectors: {
    "&::file-selector-button": {
      backgroundColor: vars.colors.default,
      border: `${rem(1)} solid ${vars.colors.defaultBorder}`,
      borderRadius: vars.radius.sm,
      color: vars.colors.defaultColor,
      cursor: "pointer",
      font: "inherit",
      marginInlineEnd: vars.spacing.sm,
      padding: `${vars.spacing.xs} ${vars.spacing.sm}`,
    },
    "&::file-selector-button:hover": { backgroundColor: vars.colors.defaultHover },
  },
});
