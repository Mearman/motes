import { em, rem } from "@mantine/core";
import { globalStyle, style } from "@vanilla-extract/css";
import { vars, workbench } from "../../theme/theme.ts";
import { PHONE_QUERY } from "../../theme/touch-targets.css.ts";
import { TOUCH_TARGET_PX } from "../../workbench/sizes.ts";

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

const COMPACT_GAP_PX = 6;
const CHIP_GAP_PX = 4;

/** Breadcrumb bar above an experiment page title. */
export const breadcrumb = style({
  alignItems: "center",
  color: workbench.quiet,
  display: "flex",
  flexWrap: "wrap",
  fontSize: vars.fontSizes.xs,
  gap: rem(COMPACT_GAP_PX),
});

/** The link back up the breadcrumb, a touch target high on a phone. */
export const breadcrumbLink = style({
  "@media": {
    [PHONE_QUERY]: {
      alignItems: "center",
      display: "inline-flex",
      minHeight: rem(TOUCH_TARGET_PX),
    },
  },
});

export const breadcrumbSep = style({
  color: workbench.divider,
  userSelect: "none",
});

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
  backgroundColor: workbench.surface,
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

/** Parameter fieldset accented cleanly when varied in the search. */
export const variedFieldset = style({
  transition: "background-color 120ms ease-out, border-color 120ms ease-out",
  selectors: {
    "&[data-varied]": {
      backgroundColor: workbench.accentTint,
      borderColor: vars.colors.primaryColors.filled,
    },
  },
  "@media": { "(prefers-reduced-motion: reduce)": { transition: "none" } },
});

/** Dropzone framing the file picker for resuming or merging logs. */
export const dropzone = style({
  backgroundColor: workbench.surfaceSubtle,
  border: `${rem(1)} dashed ${workbench.divider}`,
  borderRadius: vars.radius.md,
  display: "flex",
  flexDirection: "column",
  gap: vars.spacing.xs,
  padding: vars.spacing.sm,
  transition: "background-color 120ms ease-out, border-color 120ms ease-out",
  selectors: {
    "&:hover, &[data-dragging]": {
      backgroundColor: workbench.accentTint,
      borderColor: vars.colors.primaryColors.filled,
    },
  },
  "@media": { "(prefers-reduced-motion: reduce)": { transition: "none" } },
});

/** Pre-run guidance card inside the results column. */
export const emptyResultsCard = style({
  backgroundColor: workbench.surfaceSubtle,
});

/** Structured monospace parameter/objective pill inside BestResult. */
export const resultChip = style({
  alignItems: "baseline",
  backgroundColor: workbench.surfaceSubtle,
  border: `${rem(1)} solid ${workbench.borderSubtle}`,
  borderRadius: vars.radius.sm,
  display: "inline-flex",
  fontFamily: vars.fontFamilyMonospace,
  fontSize: vars.fontSizes.xs,
  gap: rem(CHIP_GAP_PX),
  padding: `${rem(2)} ${vars.spacing.xs}`,
});

/** The charts, as many to a row as fit. */
export const chartGrid = style({
  display: "grid",
  gap: vars.spacing.md,
  gridTemplateColumns: `repeat(auto-fit, minmax(min(100%, ${rem(CHART_MIN_PX)}), 1fr))`,
});

/** Bordered card framing an analytical figure and its table disclosure. */
export const chartCard = style({
  backgroundColor: workbench.surface,
  minWidth: 0,
  padding: vars.spacing.sm,
});

/** A chart with its caption and data table. */
export const chart = style({
  display: "flex",
  flexDirection: "column",
  gap: vars.spacing.xs,
  margin: 0,
  minWidth: 0,
});

/** A chart's drawing, as wide as its card; it is drawn at that width, so its height is its own. */
export const chartSvg = style({
  display: "block",
  overflow: "visible",
  width: "100%",
});

/** A chart's labels and ticks. */
export const chartText = style({ fill: vars.colors.text, fontSize: CHART_TEXT_PX });

/** The plotting area of a chart. */
export const plotFrame = style({ fill: workbench.stage, stroke: workbench.divider });

/** Subtle dashed gridline inside experiment plots. */
export const chartGridLine = style({
  stroke: workbench.divider,
  strokeDasharray: "3 3",
  strokeWidth: 1,
});

/** An axis. */
export const axisLine = style({ stroke: workbench.divider });

/** Soft tinted area under the convergence step curve. */
export const convergenceArea = style({
  fill: workbench.accentTint,
  stroke: "none",
});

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

/** Compact visual legend strip inside Pareto and parallel coordinate charts. */
export const chartLegend = style({
  alignItems: "center",
  color: workbench.quiet,
  display: "flex",
  flexWrap: "wrap",
  fontSize: vars.fontSizes.xs,
  gap: `${rem(CHIP_GAP_PX)} ${vars.spacing.md}`,
});

export const legendItem = style({
  alignItems: "center",
  display: "inline-flex",
  gap: rem(COMPACT_GAP_PX),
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

/** A word of the command line, kept on one line where it fits on one, so no flag is cut after its dashes. */
export const commandWord = style({ display: "inline-block", maxWidth: "100%" });

/** Card wrapping experiment data tables so headers never clip inside horizontal scrollers. */
export const tableCard = style({
  backgroundColor: workbench.surface,
  overflow: "hidden",
});

export const tableHeader = style({
  alignItems: "center",
  backgroundColor: workbench.surfaceSubtle,
  borderBottom: `${rem(1)} solid ${workbench.divider}`,
  display: "flex",
  flexWrap: "wrap",
  gap: vars.spacing.xs,
  justifyContent: "space-between",
  padding: `${vars.spacing.xs} ${vars.spacing.sm}`,
});

/** A table of numbers: digits that line up down its columns, and cells that never wrap. */
export const numericTable = style({ fontVariantNumeric: "tabular-nums" });
globalStyle(`${numericTable} :is(th, td)`, { whiteSpace: "nowrap" });

/** Right-aligned numeric table cell. */
export const numericCell = style({ textAlign: "right" });

/** Pareto front diamond indicator inside the run table, in the primary colour Mantine gives text on its light tint, which reads against a front row's tint in both schemes where the filled shade does not in the dark one. */
export const frontDiamond = style({
  color: vars.colors.primaryColors.lightColor,
});

/** A row of the run table on the Pareto front. */
export const frontRow = style({
  backgroundColor: workbench.accentTint,
  fontWeight: 600,
});

/** A tint laid over a cell's own opaque background, as the row's tint is laid over the card's. */
function tinted(colour: string): { readonly backgroundImage: string } {
  return { backgroundImage: `linear-gradient(${colour}, ${colour})` };
}

/** The cell of a run's link, held at the left edge while the rest of a wide table scrolls under it, so it is opaque and carries its row's tint itself. */
export const openCell = style({
  backgroundColor: workbench.surface,
  insetInlineStart: 0,
  position: "sticky",
  zIndex: 1,
  selectors: {
    "tbody > tr:nth-of-type(odd) > &": tinted("var(--table-striped-color)"),
    [`tbody > tr.${frontRow} > &`]: tinted(workbench.accentTint),
    "tbody > tr:hover > &": tinted("var(--table-hover-color)"),
  },
});

/** Bottom-aligns paired form fields so inputs stay level even when one label wraps onto two lines. */
export const pairGrid = style({ alignItems: "end" });
