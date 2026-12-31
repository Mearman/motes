import { rem } from "@mantine/core";
import { globalStyle, style } from "@vanilla-extract/css";
import { vars, workbench } from "../theme/theme.ts";
import { PHONE_QUERY } from "../theme/touch-targets.css.ts";
import { TOUCH_TARGET_PX } from "../workbench/sizes.ts";
import {
  PLOT_COMPACT_LINE_MIN_PX,
  PLOT_COMPACT_ROW_MIN_PX,
  PLOT_LABEL_LINE_HEIGHT,
  PLOT_LINE_MIN_PX,
  PLOT_ROW_GAP_PX,
  PLOT_ROW_MIN_PX,
  STAGE_PLOT_GAP_PX,
  STAGE_PLOT_RULE_PX,
} from "./plot-sizes.ts";

/** The side of a legend swatch, in pixels. */
const SWATCH_PX = 12;
/** The rotation that turns a swatch with one square corner into an arrowhead pointing up and right, as a headed mark is drawn. */
const ARROW_TURN = "rotate(45deg)";
/** The least side of the cursor over the picture's cells, in pixels, so it is seen where a cell is a pixel or two. */
const CURSOR_MIN_PX = 12;
/** The widths of the cursor's line and of the line round it, in pixels: one in the text's colour and one in the page's, so one of them stands out whatever the cells' colours. */
const CURSOR_LINE_PX = 2;

/** The widest the tick scrubber's least width is, in pixels, before the bar wraps it onto a row of its own. */
const SCRUBBER_MIN_PX = 184;
/** How far a slider's thumb reaches past the end of its track, in pixels: half the thumb's width. */
const THUMB_OVERHANG_PX = 12;
/** The gap kept between the end of the scrubber's thumb and the control after it, in pixels. */
const SCRUBBER_GAP_PX = 8;
const SPEED_WIDTH_PX = 84;
const SEED_WIDTH_PX = 150;
/** The seed field's width on a phone, in pixels: room for a seed of seven digits, and narrow enough that the transport and the seed share the first row. */
const NARROW_SEED_WIDTH_PX = 88;
/** The width of the scale beside a line, in characters: room for four significant digits and a sign. */
const SCALE_WIDTH_CH = 8;
const INSPECTOR_DIGEST_PX = 11;
/** The width of a transport button beside Play, in pixels: Mantine's large action icon. */
const TRANSPORT_PX = 34;
/** The most of a phone's window height the world takes, in hundredths: a square of the window's width where the window is tall enough for that, so the world is drawn across the screen and the readouts under it and the model's tabs are reached by scrolling the model's page; small enough that a tall phone shows the first parameter above the status bar with every control a touch target high. */
const NARROW_WORLD_VH = 35;
/** A phone's width: Mantine's `sm` breakpoint, as the workbench's. */
const NARROW = "screen and (max-width: 47.99em)";
/** Smallest phone width below which the numeric speed readout hides to keep the speed row single-line. */
const TINY_PHONE = "screen and (max-width: 22.5em)";
/** The toolbar's padding above and below its controls, in pixels. */
const TOOLBAR_PAD_PX = 4;
const TOOLBAR_DIVIDER_PX = 20;
const TOOLBAR_WRAP_PX = 760;
const COLOUR_BAR_HEIGHT_PX = 8;
const PILL_GAP_PX = 5;
const GAP_SM_PX = 6;
/** Minimum WCAG 2.2 SC 2.5.8 target height for legend toggle buttons. */
const LEGEND_TARGET_PX = 24;
/** The least width of the readouts beside the world where the stage is wider than tall, in pixels: room for a metric's name and value on a line. */
const SIDE_READOUT_MIN_PX = 160;

/** The stage fills the main area as a column: the world taking what is left, and the metrics and plot under it. The model's name and run controls are above the main area's tabs. It never scrolls: the world shrinks to fit. */
export const stage = style({
  display: "flex",
  flex: 1,
  flexDirection: "column",
  gap: vars.spacing.xs,
  minHeight: 0,
  minWidth: 0,
  padding: vars.spacing.sm,
});

/** The model's name and summary. */
export const stageHeader = style({
  alignItems: "baseline",
  display: "flex",
  flexWrap: "wrap",
  gap: `0 ${vars.spacing.sm}`,
  minWidth: 0,
});

/** The run controls: one row on a wide area, wrapping on a narrow one with the scrubber taking a row's spare width. */
export const toolbar = style({
  alignItems: "center",
  backgroundColor: workbench.panel,
  border: `${rem(1)} solid ${workbench.divider}`,
  borderRadius: vars.radius.md,
  containerType: "inline-size",
  display: "flex",
  flexWrap: "wrap",
  gap: vars.spacing.xs,
  padding: `${rem(TOOLBAR_PAD_PX)} ${vars.spacing.xs}`,
});

/** The buttons that play and step the model. They keep to the top of their row, beside the seed's field, when what a refused seed says makes the row taller. */
export const transport = style({ alignSelf: "flex-start" });

/** Subtle hairline divider separating logical control groups when the toolbar spans one row. */
export const toolbarDivider = style({
  backgroundColor: workbench.divider,
  flex: "none",
  height: rem(TOOLBAR_DIVIDER_PX),
  width: rem(1),
  "@container": { [`(max-width: ${String(TOOLBAR_WRAP_PX)}px)`]: { display: "none" } },
  "@media": { [NARROW]: { display: "none" } },
});

/** Half of a row of the run controls less half the gap in it: what the scrubber and the speed each ask for on a phone, so that they wrap onto a row of their own rather than being squeezed beside the seed until their tracks have no length. */
const HALF_ROW = `calc((100% - ${vars.spacing.xs}) / 2)`;

/** The tick scrubber with its label and the tick it is at, taking the bar's spare width; it keeps the room its thumb overhangs the track's end by, so the thumb never touches the control after it. */
export const tickGroup = style({
  alignItems: "center",
  display: "flex",
  flex: `1 1 ${rem(SCRUBBER_MIN_PX)}`,
  gap: rem(GAP_SM_PX),
  minWidth: rem(SCRUBBER_MIN_PX),
  paddingInlineEnd: rem(THUMB_OVERHANG_PX + SCRUBBER_GAP_PX),
  // On a phone the scrubber shares a row with the speed, half each, under the transport and the seed.
  "@media": { [NARROW]: { flex: `1 1 ${HALF_ROW}`, minWidth: 0 } },
});

/** The scrubber's label, which keeps its width so the track takes what it leaves. */
export const tickLabel = style({ flex: "none" });

/** The tick the scrubber is at, in a width that holds still as the digits change; it keeps the room the thumb at the start of the track overhangs it by, so the value is never under the thumb. */
export const tickValue = style({
  color: workbench.quiet,
  flex: "none",
  fontFamily: vars.fontFamilyMonospace,
  fontVariantNumeric: "tabular-nums",
  marginInlineEnd: rem(THUMB_OVERHANG_PX),
  minWidth: "5ch",
  textAlign: "right",
});

/** The tick scrubber's track, which takes what its label and value leave. */
export const tickSlider = style({ flex: 1, minWidth: 0 });

/** The speed with its label and value, which on a phone takes half of the scrubber's row. */
export const speedGroup = style({
  "@media": { [NARROW]: { flex: `1 1 ${HALF_ROW}`, minWidth: 0 } },
});

/** The speed slider, which on a phone takes what its label and value leave of its half of the row; it keeps the room the thumb at the start of its track overhangs it by, so the thumb and its focus ring are never over the words before it, which are the label alone where the value is hidden. */
export const speedSlider = style({
  marginInlineStart: rem(THUMB_OVERHANG_PX),
  width: rem(SPEED_WIDTH_PX),
  "@media": { [NARROW]: { flex: 1, minWidth: 0, width: "auto" } },
});

/** Fixed-width live speed readout beside the speed slider so controls never shift as digits change. */
export const speedValue = style({
  color: workbench.quiet,
  flex: "none",
  fontFamily: vars.fontFamilyMonospace,
  fontVariantNumeric: "tabular-nums",
  textAlign: "right",
  width: "5ch",
  "@media": { [TINY_PHONE]: { display: "none" } },
});

/** The seed field, wide enough for the largest seed, and narrower on a phone so the transport and the seed share a row. */
export const seedField = style({
  width: rem(SEED_WIDTH_PX),
  "@media": { [NARROW]: { width: rem(NARROW_SEED_WIDTH_PX) } },
});

/** The play button: its icon and word, and on a phone its icon alone, with its name kept for assistive technology. */
export const playButton = style({
  // On a phone, where its word is hidden, the size of the transport buttons beside it: their width, and a touch target high.
  "@media": {
    [NARROW]: { height: rem(TOUCH_TARGET_PX), paddingInline: 0, width: rem(TRANSPORT_PX) },
  },
});

globalStyle(`${playButton} .mantine-Button-section`, {
  "@media": { [NARROW]: { marginInline: 0 } },
});

/** The model's summary under its name while cut short: two lines, and one on a phone; its button shows it whole. */
export const summary = style({
  // The doubled class outranks the clamp Mantine sets from the line count.
  "@media": { [NARROW]: { selectors: { "&&": { WebkitLineClamp: "1" } } } },
});

/** The summary and the button that shows it whole, on one line, so the button's appearing changes no height. */
export const summaryRow = style({
  alignItems: "baseline",
  display: "flex",
  gap: vars.spacing.xs,
  maxWidth: "100%",
  minWidth: 0,
});

/** How far the summary's button reaches past its line above and below on a phone, so it is a touch target high and the line keeps its height. */
const SUMMARY_TOGGLE_REACH = `(${rem(TOUCH_TARGET_PX)} - 1lh) / 2`;
/** How much of that reach the summary's button has below its line rather than above it, in pixels: above it is the button beside the model's name, which reaches down over it, and enough of each must be left to press. */
const SUMMARY_TOGGLE_DROP_PX = 4;
const SUMMARY_TOGGLE_ABOVE = `calc(${SUMMARY_TOGGLE_REACH} - ${rem(SUMMARY_TOGGLE_DROP_PX)})`;
const SUMMARY_TOGGLE_BELOW = `calc(${SUMMARY_TOGGLE_REACH} + ${rem(SUMMARY_TOGGLE_DROP_PX)})`;

/** How far the button beside the model's name reaches past its own height above and below on a phone, so it is a touch target high. */
const HEADER_ACTION_REACH = `calc((${rem(TOUCH_TARGET_PX)} - var(--button-height)) / 2)`;

/** The button beside the model's name, centred on the name's line so the line keeps its height. On a phone it is a touch target high and reaches past the line, and its fill, drawn behind its content, stays as high as the button is elsewhere, so it covers neither the summary nor the page's header. */
export const headerAction = style({
  alignSelf: "center",
  "@media": {
    [PHONE_QUERY]: {
      isolation: "isolate",
      marginBlock: `calc(-1 * ${HEADER_ACTION_REACH})`,
      selectors: {
        // The class three times over outranks the fill Mantine gives a button that is hovered or pressed.
        "&&&": { backgroundColor: "transparent" },
        "&&::after": {
          backgroundColor: "var(--button-bg)",
          borderRadius: "inherit",
          content: '""',
          // Measured inside the button's border.
          insetBlock: `calc(${HEADER_ACTION_REACH} - ${rem(1)})`,
          insetInline: 0,
          position: "absolute",
          zIndex: -1,
        },
        "&&:is(:hover, :active)::after": { backgroundColor: "var(--button-hover)" },
        "&&:disabled::after": { backgroundColor: "var(--mantine-color-disabled)" },
      },
    },
  },
});

/** The button that shows the summary whole or cuts it again, which keeps its words on one line beside it. */
export const summaryToggle = style({
  flex: "none",
  whiteSpace: "nowrap",
  "@media": {
    [PHONE_QUERY]: {
      marginBlock: `calc(-1 * ${SUMMARY_TOGGLE_ABOVE}) calc(-1 * ${SUMMARY_TOGGLE_BELOW})`,
      paddingBlock: `${SUMMARY_TOGGLE_ABOVE} ${SUMMARY_TOGGLE_BELOW}`,
    },
  },
});

/** The play button's word, hidden on a phone. Both words are laid out in one cell of a grid and only the current one is seen, so the button is as wide as the wider word whatever the font and Play and Pause take the same room. */
export const playLabel = style({
  display: "inline-grid",
  "@media": { [NARROW]: { display: "none" } },
});

/** One of the play button's two words: the one that is not the button's current action keeps its room and is not drawn. */
export const playWord = style({
  gridArea: "1 / 1",
  selectors: { '&[data-current="false"]': { visibility: "hidden" } },
});

/** The stage below its run controls, a container whose shape decides whether the world's readouts sit under it or beside it. */
export const stageBody = style({
  containerName: "stage-body",
  containerType: "size",
  display: "flex",
  flex: 1,
  minHeight: 0,
  minWidth: 0,
  position: "relative",
  "@media": { [NARROW]: { containerType: "normal", flex: "none" } },
});

/** How far a long run to a tick has got, laid over the top of the stage below its run controls rather than in its column: the stage's box is the same with it shown or hidden, so appearing and going never resizes what the world and its readouts watch (WebKit reports that as a ResizeObserver loop while the page settles). */
export const seekProgress = style({
  backgroundColor: workbench.panel,
  border: `${rem(1)} solid ${workbench.divider}`,
  borderRadius: vars.radius.md,
  insetBlockStart: 0,
  insetInline: 0,
  padding: vars.spacing.xs,
  position: "absolute",
  zIndex: 1,
});

/** Where the stage below its run controls is wider than tall, the world and its readouts side by side, so the height goes to the world. */
const LANDSCAPE = "stage-body (orientation: landscape)";

/** The world over its readouts, or beside them where the stage is wider than tall. */
export const stageBodyLayout = style({
  display: "flex",
  flex: 1,
  flexDirection: "column",
  gap: vars.spacing.xs,
  minHeight: 0,
  minWidth: 0,
  "@container": { [LANDSCAPE]: { flexDirection: "row" } },
});

/** The stage's portrait orientation: where the stage below its run controls is taller than wide, the readouts sit under the world. */
const PORTRAIT = "stage-body (orientation: portrait)";

/** The world's readouts: the inspected cell, the metrics, the digest and the plot, under the world or in a column beside it. Under the world they start from the height of the inspected cell, metrics and digest, which they keep (the plot has none of its own), so the world, which shrinks to fit, gives way before a metric is cut through by the edge of the stage. */
export const stageSide = style({
  display: "flex",
  flex: "1 1 auto",
  flexDirection: "column",
  gap: vars.spacing.xs,
  minHeight: 0,
  minWidth: 0,
  "@container": {
    [LANDSCAPE]: { flex: `1 1 ${rem(SIDE_READOUT_MIN_PX)}` },
    [PORTRAIT]: { minHeight: "min-content" },
  },
});

/** The area the world is drawn in: the stage's colour, sized by what the stage leaves, and a container whose size the picture fits itself to. */
export const canvasArea = style({
  alignItems: "center",
  // As tall as it is wide where there is room, and shorter where there is not, so a stage taller than wide keeps the world under the run controls and gives the rest to the plot below, with no empty band around the world.
  aspectRatio: "1",
  containerType: "size",
  flex: "0 1 auto",
  display: "flex",
  justifyContent: "center",
  minHeight: 0,
  minWidth: 0,
  overflow: "hidden",
  // A world of an earlier version of the model, left there when a later one did not start, is not to be taken for the model beside it.
  selectors: { "&[data-stale]": { filter: "grayscale(1)", opacity: 0.45 } },
  // Beside its readouts, a square of the stage's full height, or narrower where the readouts take the width; the picture then sits at the top, under the run controls, rather than centred in a band taller than it.
  "@container": {
    [LANDSCAPE]: {
      alignItems: "flex-start",
      height: "100%",
      maxWidth: `calc(100% - ${rem(SIDE_READOUT_MIN_PX)})`,
    },
  },
  "@media": {
    // A phone gives the world a square of its width, up to a share of the window's height, ahead of the model's tabs below it.
    [NARROW]: {
      flex: "none",
      height: `min(calc(100vw - 2 * ${vars.spacing.sm}), ${String(NARROW_WORLD_VH)}dvh)`,
    },
  },
});

/** The plot under the metrics, in the stage's spare height: drawn there only while the Plots panel is not open and the whole plot fits, as the Plots panel always shows it. */
export const stagePlot = style({
  containerType: "size",
  flex: 1,
  minHeight: 0,
  overflow: "hidden",
  "@media": { [NARROW]: { display: "none" } },
});

/** The plot in the stage, above the line the stage's spare height is measured against. */
export const stagePlotFigure = style({
  borderTop: `${rem(STAGE_PLOT_RULE_PX)} solid ${workbench.borderSubtle}`,
  boxSizing: "border-box",
  height: "100%",
  paddingTop: rem(STAGE_PLOT_GAP_PX),
});

// The figure and its plots share the stage's height: each series' plot takes an equal share of what the tick labels and legend leave, so the plot fills the stage and no band is left under it.
globalStyle(`${stagePlotFigure} > figure`, {
  display: "flex",
  flexDirection: "column",
  height: "100%",
});

/** The area a box or a globe is drawn in: unlike a picture it has no shape of its own, so it takes the height the stage leaves, or the width its readouts leave beside it, and the view fills it. */
export const worldArea = style([
  canvasArea,
  {
    aspectRatio: "auto",
    flex: "1 1 0",
    "@media": { [NARROW]: { flex: "none" } },
  },
]);

/** The readouts of a box or a globe: under it, the metrics only, so the world has all the rest of a stage taller than wide; beside it, as the readouts of a picture. */
export const worldSide = style([stageSide, { "@container": { [PORTRAIT]: { flex: "none" } } }]);

globalStyle(`${worldSide} ${stagePlot}`, { "@container": { [PORTRAIT]: { display: "none" } } });

/** What the world's place holds before the first frame: what is waited for, over the shape of the world to come. */
export const waitingWorld = style({
  alignItems: "center",
  display: "flex",
  flexDirection: "column",
  gap: vars.spacing.sm,
});

/** The positioned box that holds the cell canvas with the agent canvas laid exactly over it, sized by the stage to the largest box of the picture's shape the area holds. */
export const pictureFrame = style({
  cursor: "crosshair",
  maxHeight: "100%",
  maxWidth: "100%",
  position: "relative",
});

/** What takes the keyboard's focus for the picture: over the whole of it, drawing nothing but the ring round it while it has the focus, and letting the pointer through. */
export const cellPicker = style({
  background: "none",
  border: "none",
  inset: 0,
  outline: "none",
  padding: 0,
  pointerEvents: "none",
  position: "absolute",
  selectors: {
    "&:focus-visible": {
      outline: `${rem(CURSOR_LINE_PX)} solid ${vars.colors.primaryColors.filled}`,
      outlineOffset: rem(CURSOR_LINE_PX),
    },
  },
});

/** The keyboard's cursor over the picture's cells, placed by the middle of its cell. */
export const cellCursor = style({
  boxShadow: `0 0 0 ${rem(CURSOR_LINE_PX)} ${vars.colors.text}, 0 0 0 ${rem(CURSOR_LINE_PX * 2)} ${vars.colors.body}`,
  minHeight: rem(CURSOR_MIN_PX),
  minWidth: rem(CURSOR_MIN_PX),
  pointerEvents: "none",
  position: "absolute",
  transform: "translate(-50%, -50%)",
});

/** The box the 3D view fills: the whole area, which the view fits its drawing to. */
export const worldFrame = style({
  height: "100%",
  width: "100%",
});

globalStyle(`${worldFrame} > *`, { maxHeight: "100%" });

/** Framed inline bar under the world displaying the cell or agent picked. */
export const readoutBar = style({
  alignItems: "center",
  backgroundColor: workbench.surfaceSubtle,
  border: `${rem(1)} solid ${workbench.divider}`,
  borderRadius: vars.radius.sm,
  display: "flex",
  gap: vars.spacing.xs,
  justifyContent: "space-between",
  padding: `${rem(2)} ${vars.spacing.xs}`,
});

/** The readout of the cell last picked, in the bar under the world. */
export const readoutLine = style({
  alignItems: "center",
  display: "flex",
  gap: rem(GAP_SM_PX),
  minWidth: 0,
  overflowWrap: "anywhere",
});

/** The mark beside the readout, which keeps its size however many lines the readout takes. */
export const readoutMark = style({ flex: "none" });

/** The metrics of the tick shown with the world's digest under them. The digest has its own line whatever the metrics are, so the strip is as tall before the first frame, when only the tick is listed, as after it, when every metric is, and nothing below it moves as the frame arrives. */
export const metricsStrip = style({
  alignItems: "flex-start",
  display: "flex",
  flexDirection: "column",
  fontVariantNumeric: "tabular-nums",
  gap: rem(TOOLBAR_PAD_PX),
});

globalStyle(`${metricsStrip} > p`, {
  display: "flex",
  flexWrap: "wrap",
  gap: rem(TOOLBAR_PAD_PX),
  margin: 0,
  overflowWrap: "anywhere",
});

/** Structured metric readout pill inside the strip (keeps sibling textContent contiguous). */
export const metricPill = style({
  alignItems: "baseline",
  backgroundColor: workbench.surfaceSubtle,
  border: `${rem(1)} solid ${workbench.borderSubtle}`,
  borderRadius: vars.radius.sm,
  display: "inline-flex",
  gap: rem(PILL_GAP_PX),
  padding: `${rem(1)} ${rem(GAP_SM_PX)}`,
});

export const metricKey = style({
  color: workbench.quiet,
  fontSize: vars.fontSizes.xs,
});

export const metricVal = style({
  fontFamily: vars.fontFamilyMonospace,
  fontWeight: 600,
});

/** The digest that shows two engines reached the same world, in the monospace face so its digits line up. */
export const digest = style({
  alignItems: "center",
  display: "inline-flex",
  gap: rem(TOOLBAR_PAD_PX),
});

/** The digest's row before the first frame: it takes its space and shows nothing. */
export const digestPending = style([digest, { visibility: "hidden" }]);

globalStyle(`${digest} output`, { fontFamily: vars.fontFamilyMonospace });

/** The cell canvas: one canvas pixel per cell, scaled up without smoothing so cells stay crisp, on the stage's colour, which shows where the patches are hidden. */
export const pixelCanvas = style({
  backgroundColor: workbench.stage,
  border: `${rem(1)} solid ${workbench.divider}`,
  borderRadius: vars.radius.sm,
  boxShadow: vars.shadows.xs,
  display: "block",
  height: "100%",
  imageRendering: "pixelated",
  objectFit: "contain",
  width: "100%",
});

/** The canvas of a hexagonal lattice's cells, cut to their outline, which leaves no straight edge for a border to follow; it is drawn at the screen's own resolution, so it is scaled smoothly. */
export const hexCanvas = style({
  backgroundColor: workbench.stage,
  display: "block",
  height: "100%",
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

/** One series' plot: its name and latest value above, its scale at the left and its line to the right of the scale. */
export const plotRow = style({
  display: "grid",
  // A row shares the height the stage gives its plot, and never takes less than its labels need, so a short stage draws no plot rather than one whose labels run into each other (`plotHeight`).
  flex: `1 0 ${rem(PLOT_ROW_MIN_PX - PLOT_ROW_GAP_PX)}`,
  gridTemplateAreas: '"header header" "scale line"',
  gridTemplateRows: `auto minmax(${rem(PLOT_LINE_MIN_PX)}, 1fr)`,
  gridTemplateColumns: `${String(SCALE_WIDTH_CH)}ch minmax(0, 1fr)`,
  marginBottom: rem(PLOT_ROW_GAP_PX),
});

/** One series' plot in a compact plot: its name, scale and value on one line above its line, which takes the whole width, so the line can be as short as a line is drawn and still leave no label beside it. */
export const plotRowCompact = style({
  display: "grid",
  flex: `1 0 ${rem(PLOT_COMPACT_ROW_MIN_PX - PLOT_ROW_GAP_PX)}`,
  gridTemplateAreas: '"header" "line"',
  gridTemplateColumns: "minmax(0, 1fr)",
  gridTemplateRows: `auto minmax(${rem(PLOT_COMPACT_LINE_MIN_PX)}, 1fr)`,
  marginBottom: rem(PLOT_ROW_GAP_PX),
});

// A compact plot's line takes the height its row is given and no more: without size containment the picture's own shape (its view box) is its least height, which held each row taller than the stage gives the plot and pushed the page past the window.
globalStyle(`${plotRowCompact} > svg`, { contain: "size" });

/** A compact plot's scale on its header's line: the series' least and greatest values, quiet beside its name. */
export const plotRange = style({
  color: workbench.quiet,
  fontFamily: vars.fontFamilyMonospace,
  fontSize: vars.fontSizes.xs,
  fontVariantNumeric: "tabular-nums",
  lineHeight: String(PLOT_LABEL_LINE_HEIGHT),
});

/** A series' value at the hovered tick or the latest, at the end of its header's line. */
export const plotValue = style({ marginInlineStart: "auto" });

/** A series' name and its value at the hovered tick, or the latest; a header too narrow for its parts on one line wraps them rather than drawing one over another. */
export const plotRowHeader = style({
  alignItems: "baseline",
  columnGap: vars.spacing.xs,
  display: "flex",
  flexWrap: "wrap",
  gridArea: "header",
  minWidth: 0,
  overflowWrap: "anywhere",
});

/** A series' greatest value above its least, at the height of its own line, since each series is drawn between its own extremes. */
export const plotScale = style({
  color: workbench.quiet,
  display: "flex",
  flexDirection: "column",
  fontFamily: vars.fontFamilyMonospace,
  fontSize: vars.fontSizes.xs,
  fontVariantNumeric: "tabular-nums",
  gridArea: "scale",
  lineHeight: String(PLOT_LABEL_LINE_HEIGHT),
  justifyContent: "space-between",
  paddingInlineEnd: vars.spacing.xs,
  textAlign: "right",
});

/** A series' line, as wide as its panel and one row high. */
export const plotSvg = style({
  display: "block",
  gridArea: "line",
  height: "100%",
  touchAction: "none",
  width: "100%",
});

/** What a plot with a single sample says in place of its line, over the plot's frame. */
export const plotWaiting = style({
  alignSelf: "center",
  gridArea: "line",
  justifySelf: "center",
  pointerEvents: "none",
});

/** The plot's background and border, in the panel's colours. */
export const plotFrame = style({
  fill: workbench.panel,
  stroke: workbench.divider,
});

/** Quiet dashed reference gridline inside the live metrics plot. */
export const plotGridLine = style({
  stroke: workbench.divider,
  strokeDasharray: "3 3",
  strokeWidth: 1,
});

/** Interactive hover crosshair inside the live metrics plot. */
export const plotCrosshair = style({
  stroke: workbench.quiet,
  strokeWidth: 1,
});

/** Clickable legend chip inside the metrics plot, sized to meet the 24px target minimum. */
export const plotLegendChip = style({
  alignItems: "center",
  border: `${rem(1)} solid ${workbench.borderSubtle}`,
  borderRadius: vars.radius.sm,
  cursor: "pointer",
  display: "inline-flex",
  fontVariantNumeric: "tabular-nums",
  maxWidth: "100%",
  minHeight: rem(LEGEND_TARGET_PX),
  padding: `${rem(2)} ${vars.spacing.xs}`,
  transition: "background-color 120ms ease-out",
  selectors: {
    "&:hover": { backgroundColor: workbench.surfaceSubtle },
    "&[data-hidden]": { textDecoration: "line-through" },
    "&:focus-visible": {
      outline: `${rem(2)} solid ${vars.colors.primaryColors.filled}`,
      outlineOffset: rem(1),
    },
  },
  "@media": { "(prefers-reduced-motion: reduce)": { transition: "none" } },
});

/** A legend entry of the plot: its swatch, name, and sample value, breaking gracefully if a metric name is very long. */
export const legendEntry = style({ minWidth: 0, overflowWrap: "anywhere" });

/** How a mark of the legend fades while the layer or series it stands for is switched off. Only the marks fade: the text beside them says what is hidden, so it keeps its contrast. */
const fadesWhenHidden = {
  transition: "opacity 120ms ease-out",
  selectors: { "[data-hidden] &": { opacity: 0.4 } },
  "@media": { "(prefers-reduced-motion: reduce)": { transition: "none" } },
} as const;

/** A legend swatch: a small square of a line's or a layer's colour. */
export const swatch = style({
  ...fadesWhenHidden,
  borderRadius: vars.radius.xs,
  display: "inline-block",
  flex: "none",
  height: rem(SWATCH_PX),
  width: rem(SWATCH_PX),
});

/** The swatch of the patches, outlined so a palette that starts at the panel's colour still shows its edge. */
export const cellsSwatch = style([swatch, { border: `${rem(1)} solid ${workbench.markEdge}` }]);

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

/** Subtle gradient colourbar strip showing a continuous cell layer's value mapping. */
export const colourBar = style({
  ...fadesWhenHidden,
  border: `${rem(1)} solid ${workbench.divider}`,
  borderRadius: vars.radius.xs,
  height: rem(COLOUR_BAR_HEIGHT_PX),
  width: "100%",
});

/** The list of a two-valued layer's colours, drawn as a row without a list's markers. */
export const valueList = style({ listStyle: "none", margin: 0, padding: 0 });

/** Card wrapper for each layer switch, whose marks fade when it is unchecked. */
export const layerCard = style({ backgroundColor: workbench.surface });

/** Highlighted inspector card when a cell or agent is selected. */
export const inspectorCard = style({
  backgroundColor: workbench.accentTint,
  borderColor: vars.colors.primaryColors.filled,
});

/** Quiet prompt card inside the inspector before a cell or agent is picked. */
export const inspectorPrompt = style({
  backgroundColor: workbench.surfaceSubtle,
});

/** Compact monospace styling so 16-character digests stay on one line at default panel width. */
export const inspectorDigest = style({
  fontSize: rem(INSPECTOR_DIGEST_PX),
  overflowWrap: "anywhere",
  paddingInline: rem(TOOLBAR_PAD_PX),
});

/** Header strip above the run table inside the bottom panel. */
export const runTableHeader = style({
  alignItems: "center",
  borderBottom: `${rem(1)} solid ${workbench.borderSubtle}`,
  display: "flex",
  gap: vars.spacing.xs,
  justifyContent: "space-between",
  padding: `${rem(GAP_SM_PX)} ${vars.spacing.sm}`,
});

/** The run table's panel: its header over a table that takes what is left. */
export const runTable = style({
  display: "flex",
  flex: 1,
  flexDirection: "column",
  minHeight: 0,
  minWidth: 0,
});

/** Opaque sticky table header so scrolled rows do not show through in the run table. */
export const stickyTableHead = style({
  backgroundColor: workbench.panel,
  zIndex: 1,
});

/** A panel of the model in the side or bottom panel: a padded column that scrolls inside its pane. */
export const modelPanel = style({
  display: "flex",
  flexDirection: "column",
  gap: vars.spacing.sm,
  padding: vars.spacing.sm,
});

/** The button that opens the model in an experiment: its label wraps onto a second line in a narrow side panel instead of being cut off. */
export const searchButton = style({
  // The doubled class outranks the fixed height Mantine gives a button.
  selectors: {
    "&&": { height: "auto", minHeight: "var(--button-height)", paddingBlock: vars.spacing.xs },
  },
});

globalStyle(`${searchButton} .mantine-Button-label`, { textAlign: "start", whiteSpace: "normal" });
