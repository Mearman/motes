import { em, getDefaultZIndex, rem } from "@mantine/core";
import { globalStyle, keyframes, style } from "@vanilla-extract/css";
import { vars, workbench } from "../theme/theme.ts";
import { PHONE_QUERY } from "../theme/touch-targets.css.ts";
import {
  ACTIVITY_WIDTH,
  BOTTOM_HEIGHT,
  PAGE_MIN_HEIGHT_PX,
  PHONE_STATUS_HEIGHT,
  SKIP_ROW_HEIGHT,
  STATUS_HEIGHT,
  STATUS_ICON_PX,
  TOUCH_TARGET_PX,
} from "./sizes.ts";

const ACCENT_WIDTH_PX = 3;
const ACCENT_BAR = rem(ACCENT_WIDTH_PX);
/** How far the open activity's accent bar stops short of its button's top and bottom, in pixels. */
const ACCENT_INSET_PX = 8;
/** Horizontal offset placing the active bar along the left edge of the 76px activity bar outside the 72px button. */
const ACCENT_OFFSET_PX = -2;
const CRUMB_MAX_PX = 220;
const OUTPUT_PAD_Y_PX = 3;
const OUTPUT_PAD_X_PX = 6;
const STATUS_DIVIDER_PX = 12;
const FOCUS_INSET_PX = -2;
/** The width of the side panel's resize handle's target, in pixels: the WCAG 2.2 least target size. */
const RESIZE_TARGET_PX = 24;
/** The height of a panel's title row, in pixels. */
const TITLE_HEIGHT_PX = 36;
/** The gap between an icon and its text in the status bar, in pixels. */
const STATUS_GAP_PX = 4;
/** The least height of a status bar item, in pixels: the WCAG 2.2 minimum target size. */
const STATUS_TARGET_PX = 24;
const STATUS_PADDING_PX = 6;
/** The width below which the status bar drops its secondary items, in pixels. */
const WIDE_STATUS_PX = 720;
const TINY_STATUS_PX = 360;
const TINY_STATUS_GAP_PX = 2;
/** The diameter of the run state's dot, in pixels. */
const RUN_DOT_PX = 8;
/** The diameter of the error indicator dot on the bottom panel toggle, in pixels. */
const PROBLEM_DOT_PX = 6;
/** The diameter of a category dot inside the side explorer, in pixels. */
const SIDE_DOT_PX = 8;

const playPulse = keyframes({
  "0%, 100%": { opacity: 1, transform: "scale(1)" },
  "50%": { opacity: 0.55, transform: "scale(0.85)" },
});

/** The header: the link past it while that has the focus, above its row of controls. */
export const header = style({
  backgroundColor: workbench.chrome,
  borderBottom: `${rem(1)} solid ${workbench.divider}`,
  display: "flex",
  flexDirection: "column",
  paddingInline: vars.spacing.sm,
});

/** The header's controls: the brand, where the user is, the command palette's button and the shortcuts toggle. */
export const headerRow = style({
  alignItems: "center",
  display: "flex",
  flex: 1,
  gap: vars.spacing.sm,
  minHeight: 0,
});

/** The brand mark and name, a link home. */
export const brand = style({
  alignItems: "center",
  borderRadius: vars.radius.sm,
  color: vars.colors.text,
  display: "flex",
  flex: "none",
  fontWeight: 700,
  gap: vars.spacing.xs,
  letterSpacing: "-0.02em",
  paddingInline: rem(2),
  textDecoration: "none",
  "@media": { [PHONE_QUERY]: { minHeight: rem(TOUCH_TARGET_PX) } },
  selectors: {
    "&:focus-visible": {
      outline: `${rem(2)} solid ${vars.colors.primaryColors.filled}`,
      outlineOffset: rem(2),
    },
  },
});

/** Quiet breadcrumb separator and current page label beside the brand on wide screens. */
export const headerSep = style({
  color: workbench.divider,
  flex: "none",
  fontSize: vars.fontSizes.sm,
  userSelect: "none",
});

export const headerCrumb = style({
  color: workbench.quiet,
  maxWidth: rem(CRUMB_MAX_PX),
  minWidth: 0,
});

/** The button that opens the command palette, centred like an editor's command centre. */
export const paletteButton = style({
  flex: "0 1 28rem",
  marginInline: "auto",
  minWidth: 0,
  transition: "border-color 120ms ease-out, background-color 120ms ease-out",
  "@media": { "(prefers-reduced-motion: reduce)": { transition: "none" } },
});

/** The navbar holds the activity bar and the side panel side by side. */
export const navbar = style({
  backgroundColor: workbench.panel,
  flexDirection: "row",
  // The side panel's resize handle is drawn as a thin line but takes the pointer across the WCAG 2.2 least target size.
  vars: { "--app-shell-resize-handle-size": rem(RESIZE_TARGET_PX) },
});

/** The column of activity buttons down the left edge. */
export const activityBar = style({
  alignItems: "center",
  backgroundColor: workbench.chrome,
  borderRight: `${rem(1)} solid ${workbench.divider}`,
  display: "flex",
  flex: "none",
  flexDirection: "column",
  gap: vars.spacing.xs,
  paddingBlock: vars.spacing.xs,
  width: rem(ACTIVITY_WIDTH),
});

/** An activity button; the open one carries a bar in the primary colour on its leading edge, as in an editor. */
export const activity = style({
  position: "relative",
  transition: "background-color 120ms ease-out, color 120ms ease-out",
  selectors: {
    '&[aria-pressed="true"]::before': {
      backgroundColor: vars.colors.primaryColors.filled,
      borderRadius: ACCENT_BAR,
      content: '""',
      insetBlock: rem(ACCENT_INSET_PX),
      insetInlineStart: rem(ACCENT_OFFSET_PX),
      position: "absolute",
      width: ACCENT_BAR,
    },
    // Drawn in the chrome's quiet colour, unlike the available activities, with a note under it that says why; the quiet colour passes the text contrast on the chrome, so the words stay legible.
    "&[data-unavailable]": {
      color: workbench.quiet,
      cursor: "not-allowed",
    },
  },
  "@media": { "(prefers-reduced-motion: reduce)": { transition: "none" } },
});

/** The size of an activity's label, in pixels. */
const ACTIVITY_LABEL_PX = 10;

/** An activity's visible name under its icon, which the bar's width holds at every window width; the button's accessible name and tooltip carry it too. */
export const activityLabel = style({
  display: "block",
  fontSize: rem(ACTIVITY_LABEL_PX),
  fontWeight: 500,
  letterSpacing: "-0.01em",
  lineHeight: 1.1,
  marginTop: rem(2),
});

/** The note under an unavailable activity saying why it is unavailable: the label's size, set lighter and slanted in the chrome's quiet colour, and drawn close under the item, so it reads as a note on it rather than as an item of its own. */
export const activityHint = style([
  activityLabel,
  {
    color: workbench.quiet,
    fontStyle: "italic",
    fontWeight: 400,
    marginTop: `calc(-1 * ${vars.spacing.xs})`,
    textAlign: "center",
    width: rem(ACTIVITY_WIDTH),
  },
]);

globalStyle(`${activity} .mantine-ActionIcon-icon`, {
  flexDirection: "column",
  paddingInline: rem(2),
});

/** Pushes the last activity buttons to the bottom of the bar. */
export const activitySpacer = style({ flex: 1 });

/** The side panel beside the activity bar. */
export const sidePanel = style({
  display: "flex",
  flex: 1,
  flexDirection: "column",
  minHeight: 0,
  minWidth: 0,
  scrollbarColor: `${workbench.scrollbarThumb} transparent`,
  scrollbarWidth: "thin",
});

/** The side panel's title row. */
export const sideTitle = style({
  alignItems: "center",
  borderBottom: `${rem(1)} solid ${workbench.divider}`,
  color: workbench.quiet,
  display: "flex",
  fontSize: vars.fontSizes.xs,
  fontWeight: 700,
  justifyContent: "space-between",
  letterSpacing: "0.06em",
  minHeight: rem(TITLE_HEIGHT_PX),
  paddingInline: vars.spacing.sm,
  textTransform: "uppercase",
});

/** How far apart a worked example's title in the side bar sets its lines, as a multiple of its size: a title that wraps reads as one, not as two lines with a gap. */
const EXAMPLE_LEADING = 1.3;

/** A worked example's title in the side bar: a block, so its own leading spaces its lines; an inline title's lines take the taller leading of the block around it. */
export const exampleLabel = style({ display: "block", lineHeight: EXAMPLE_LEADING });

/** Coloured category dot inside the side model explorer. */
export const sideCategoryDot = style({
  borderRadius: "50%",
  display: "inline-block",
  flex: "none",
  height: rem(SIDE_DOT_PX),
  width: rem(SIDE_DOT_PX),
});

/** The main area: the page above the bottom panel, filling the space between the header and the status bar. */
export const main = style({
  display: "flex",
  flexDirection: "column",
  height: "100dvh",
  minWidth: 0,
  // It takes focus only from the app, to say where the next Tab starts, and is no control, so a ring round the whole page would say nothing.
  outline: "none",
});

/** The row of the link past the header: a row of its own above the controls while the link has the focus, so it covers none of them, and out of the layout and out of sight, though its link is still focusable, while it does not. */
export const skipRow = style({
  alignItems: "center",
  display: "flex",
  flex: "none",
  height: rem(SKIP_ROW_HEIGHT),
  selectors: {
    "&:not([data-shown])": { clipPath: "inset(50%)", position: "absolute" },
  },
});

/** The page the address names, scrolling within its own area. */
export const page = style({
  display: "flex",
  flex: 1,
  flexDirection: "column",
  minHeight: 0,
  minWidth: 0,
  overflow: "auto",
  scrollbarColor: `${workbench.scrollbarThumb} transparent`,
  scrollbarWidth: "thin",
});

/** The bottom panel. */
export const bottomPanel = style({
  backgroundColor: workbench.panel,
  display: "flex",
  flex: "none",
  flexDirection: "column",
  minHeight: 0,
  // Never so tall that the page above keeps less than its least height, nor shorter than the panel's own least.
  maxHeight: `max(${rem(BOTTOM_HEIGHT.min)}, calc(100% - ${rem(PAGE_MIN_HEIGHT_PX)}))`,
});

/** Full-width header bar of the bottom panel so the divider spans underneath the action icons as well as the tabs. */
export const bottomHeader = style({
  alignItems: "center",
  borderBottom: `${rem(1)} solid ${workbench.divider}`,
  display: "flex",
  // The tabs and the dock's buttons share one row: a dock too narrow for all its tabs scrolls the tab list sideways (`bottomTabList`) while the buttons keep their place.
  flexWrap: "nowrap",
  justifyContent: "space-between",
});

/** The padding of a compact dock's tab, in pixels, so the three tabs of the side panel and its move button fit its least width on one row. */
const COMPACT_TAB_PAD_PX = 3;

/** A tab of a compact dock: its label, in the small size, plus an equal share of the row's free space with little padding of its own. It never gives up its label's room: a row too narrow for all its tabs scrolls, where tabs drawn over one another could not be pressed. */
export const compactTab = style({
  selectors: {
    "&&": {
      flex: "1 0 auto",
      fontSize: vars.fontSizes.xs,
      paddingInline: rem(COMPACT_TAB_PAD_PX),
    },
  },
});

/** The tabs of a dock: one row that scrolls sideways rather than wrapping, whatever the dock's width, with the header's divider under it instead of the list's own. */
export const bottomTabList = style({
  flex: "1 1 auto",
  minWidth: 0,
  selectors: {
    "&&": { flexWrap: "nowrap", overflowX: "auto", scrollbarWidth: "none" },
    "&&::before": { borderBottom: "none" },
  },
});

/** The rows of the output log, in the monospace face. */
export const outputList = style({
  fontFamily: vars.fontFamilyMonospace,
  fontSize: vars.fontSizes.xs,
  listStyle: "none",
  margin: 0,
  padding: `${vars.spacing.xs} ${vars.spacing.sm}`,
});

export const outputEntry = style({
  alignItems: "baseline",
  borderRadius: vars.radius.xs,
  display: "flex",
  gap: vars.spacing.xs,
  padding: `${rem(OUTPUT_PAD_Y_PX)} ${rem(OUTPUT_PAD_X_PX)}`,
  selectors: { "&:hover": { backgroundColor: workbench.surfaceSubtle } },
});

/** The text of an entry that reports a problem. */
export const outputProblem = style({ color: workbench.danger });

export const outputDot = style({
  borderRadius: "50%",
  flex: "none",
  height: rem(PROBLEM_DOT_PX),
  width: rem(PROBLEM_DOT_PX),
});

/** The status bar along the bottom. */
export const statusBar = style({
  alignItems: "center",
  backgroundColor: workbench.chrome,
  borderTop: `${rem(1)} solid ${workbench.divider}`,
  color: workbench.quiet,
  display: "flex",
  fontSize: vars.fontSizes.xs,
  gap: rem(STATUS_GAP_PX),
  overflow: "hidden",
  paddingInline: vars.spacing.xs,
  whiteSpace: "nowrap",
  "@media": {
    // A phone's bar keeps its width for its items' words rather than its ends.
    [PHONE_QUERY]: { paddingInline: rem(STATUS_GAP_PX) },
    [`(max-width: ${em(TINY_STATUS_PX)})`]: { gap: rem(TINY_STATUS_GAP_PX) },
  },
});

/** Hairline vertical separator between status segments. */
export const statusDivider = style({
  backgroundColor: workbench.divider,
  flex: "none",
  height: rem(STATUS_DIVIDER_PX),
  width: rem(1),
});

/** An item of the status bar, with digits that line up as they change. */
export const statusItem = style({
  alignItems: "center",
  display: "inline-flex",
  fontSize: "inherit",
  fontVariantNumeric: "tabular-nums",
  gap: rem(STATUS_GAP_PX),
  minHeight: rem(STATUS_TARGET_PX),
  minWidth: 0,
  overflow: "hidden",
  paddingInline: rem(STATUS_PADDING_PX),
  textOverflow: "ellipsis",
});

/** Interactive button in the status bar with clean hover and focus styles. */
export const statusButton = style([
  statusItem,
  {
    borderRadius: vars.radius.sm,
    cursor: "pointer",
    transition: "background-color 120ms ease-out, color 120ms ease-out",
    selectors: {
      "&:hover": {
        backgroundColor: vars.colors.defaultHover,
        color: vars.colors.text,
      },
      "&:focus-visible": {
        outline: `${rem(2)} solid ${vars.colors.primaryColors.filled}`,
        outlineOffset: rem(FOCUS_INSET_PX),
      },
    },
    "@media": { "(prefers-reduced-motion: reduce)": { transition: "none" } },
  },
]);

/** An item of the status bar that gives way when the bar runs short: its first column, which holds a {@link sheddingLabel} that starts with an icon, narrows down to that icon, and what follows it keeps its width. */
export const sheddingItem = style([
  statusItem,
  {
    display: "inline-grid",
    gridAutoColumns: "max-content",
    gridAutoFlow: "column",
    gridTemplateColumns: `minmax(${rem(STATUS_ICON_PX)}, max-content)`,
    minWidth: "min-content",
  },
]);

/** Parts of the bar in a row, of which those there is not the width for go whole, the last first: they wrap to a second line, which the box, one line high, does not show. */
export const sheddingLabel = style({
  alignContent: "flex-start",
  columnGap: rem(STATUS_GAP_PX),
  display: "flex",
  flexWrap: "wrap",
  height: rem(STATUS_TARGET_PX),
  minWidth: 0,
  overflow: "hidden",
});

/** The {@link sheddingLabel} that has only the width the bar's other items leave, so it gives up every part before they give up any of theirs, and that sets the items after it at the bar's right end. */
export const leftoverWidth = style({ flex: "1 1 0" });

/** A part of a {@link sheddingLabel}, as high as its one line and never narrowed. */
export const sheddingPart = style({
  alignItems: "center",
  display: "inline-flex",
  flex: "none",
  height: rem(STATUS_TARGET_PX),
});

/** A status bar item that keeps its whole width when the bar runs short. */
export const keep = style({ flexShrink: 0 });

/** An item of the status bar that only fits on a wide screen. */
export const wideOnly = style({
  "@media": { [`(max-width: ${em(WIDE_STATUS_PX)})`]: { display: "none" } },
});

/** Words shown only on a phone, in place of longer ones a wider window shows ({@link widerThanPhone}). */
export const phoneOnly = style({
  "@media": { [`not ${PHONE_QUERY}`]: { display: "none" } },
});

/** Words shown only in a window wider than a phone, which a phone replaces with shorter ones ({@link phoneOnly}). */
export const widerThanPhone = style({
  "@media": { [PHONE_QUERY]: { display: "none" } },
});

/** The dot that shows whether the simulation runs or stopped with an error. */
export const runDot = style({
  backgroundColor: vars.colors.gray[6],
  borderRadius: "50%",
  flex: "none",
  height: rem(RUN_DOT_PX),
  width: rem(RUN_DOT_PX),
  selectors: {
    "&[data-error]": { backgroundColor: workbench.danger },
    "&[data-playing]": {
      animation: `${playPulse} 1.4s ease-in-out infinite`,
      backgroundColor: vars.colors.primaryColors.filled,
    },
  },
  "@media": {
    "(prefers-reduced-motion: reduce)": {
      selectors: { "&[data-playing]": { animation: "none" } },
    },
  },
});

/** Small problem dot badge overlaid on the bottom panel toggle when an error has been logged. */
export const problemBadge = style({
  position: "relative",
});

export const problemDot = style({
  backgroundColor: workbench.danger,
  borderRadius: "50%",
  height: rem(PROBLEM_DOT_PX),
  position: "absolute",
  right: rem(2),
  top: rem(2),
  width: rem(PROBLEM_DOT_PX),
});

/** The bottom-right stack of toasts, where the app shows them. Mantine renders a stack for every position, so only that one moves; the doubled class outranks the position Mantine gives it. */
const TOASTS = '&&[data-position="bottom-right"]';

/** The stacks of toasts, lifted clear of the status bar. They are drawn outside the app shell, whose own variables do not reach them, so its status bar's heights are named here. */
export const notifications = style({
  "@media": {
    [PHONE_QUERY]: {
      selectors: {
        [TOASTS]: { bottom: `calc(${rem(PHONE_STATUS_HEIGHT)} + ${vars.spacing.sm})` },
      },
    },
  },
  selectors: { [TOASTS]: { bottom: `calc(${rem(STATUS_HEIGHT)} + ${vars.spacing.sm})` } },
});

/** A place a page draws into from its own tree: fills the pane it sits in and lays its content out as a column. What the page floats over it is placed against it. */
export const slot = style({
  display: "flex",
  flex: 1,
  flexDirection: "column",
  minHeight: 0,
  minWidth: 0,
  position: "relative",
});

/** Tabs that fill their panel: the tab list above the shown panel, which takes the rest. */
export const panelTabs = style({
  display: "flex",
  flex: 1,
  flexDirection: "column",
  minHeight: 0,
  minWidth: 0,
  selectors: { "&[hidden]": { display: "none" } },
});

/** A tab's panel, filling what the tab list leaves and scrolling inside itself. */
export const tabPanel = style({
  display: "flex",
  flex: 1,
  flexDirection: "column",
  minHeight: 0,
  overflow: "auto",
  scrollbarColor: `${workbench.scrollbarThumb} transparent`,
  scrollbarWidth: "thin",
});

/** An icon button that a finger presses on a phone, where it grows to a touch target; a wider window keeps it compact for a pointer. */
export const touchTarget = style({
  "@media": { [PHONE_QUERY]: { minHeight: rem(TOUCH_TARGET_PX), minWidth: rem(TOUCH_TARGET_PX) } },
});

/** The width of the drop target's outline, in pixels. */
const DROP_OUTLINE_PX = 2;

/** Where a panel being dragged docks if it is let go now: the dock's place, tinted and outlined over the page in the primary colour, letting the pointer through. */
export const dropOverlay = style({
  background: workbench.accentTint,
  border: `${rem(DROP_OUTLINE_PX)} solid ${vars.colors.primaryColors.filled}`,
  borderRadius: vars.radius.sm,
  boxSizing: "border-box",
  pointerEvents: "none",
  position: "fixed",
  zIndex: getDefaultZIndex("max"),
});
