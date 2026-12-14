import { em, rem } from "@mantine/core";
import { globalStyle, style } from "@vanilla-extract/css";
import { vars, workbench } from "../theme/theme.ts";
import { ACTIVITY_WIDTH, STATUS_HEIGHT } from "./sizes.ts";

const ACCENT_BAR = rem(2);
/** How far the open activity's accent bar stops short of its button's top and bottom, in pixels. */
const ACCENT_INSET_PX = 6;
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
/** The diameter of the run state's dot, in pixels. */
const RUN_DOT_PX = 8;

/** The header: the brand, where the user is, the command palette's button and the scheme toggle. */
export const header = style({
  alignItems: "center",
  backgroundColor: workbench.chrome,
  borderBottom: `${rem(1)} solid ${workbench.divider}`,
  display: "flex",
  gap: vars.spacing.sm,
  paddingInline: vars.spacing.sm,
});

/** The brand mark and name, a link home. */
export const brand = style({
  alignItems: "center",
  color: vars.colors.text,
  display: "flex",
  flex: "none",
  fontWeight: 700,
  gap: vars.spacing.xs,
  letterSpacing: "-0.01em",
  textDecoration: "none",
});

/** The button that opens the command palette, centred like an editor's command centre. */
export const paletteButton = style({
  flex: "0 1 28rem",
  marginInline: "auto",
  minWidth: 0,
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
  selectors: {
    '&[aria-pressed="true"]::before': {
      backgroundColor: vars.colors.primaryColors.filled,
      borderRadius: ACCENT_BAR,
      content: '""',
      insetBlock: rem(ACCENT_INSET_PX),
      insetInlineStart: `calc(-1 * ${vars.spacing.xs} + ${rem(1)})`,
      position: "absolute",
      width: ACCENT_BAR,
    },
  },
});

/** The size of an activity's label, in pixels. */
const ACTIVITY_LABEL_PX = 10;

/** An activity's visible name under its icon, which the bar's width holds at every window width; the button's accessible name and tooltip carry it too. */
export const activityLabel = style({
  display: "block",
  fontSize: rem(ACTIVITY_LABEL_PX),
  fontWeight: 500,
  lineHeight: 1.1,
  marginTop: rem(2),
});

globalStyle(`${activity} .mantine-ActionIcon-icon`, { flexDirection: "column" });

/** Pushes the last activity buttons to the bottom of the bar. */
export const activitySpacer = style({ flex: 1 });

/** The side panel beside the activity bar. */
export const sidePanel = style({
  display: "flex",
  flex: 1,
  flexDirection: "column",
  minHeight: 0,
  minWidth: 0,
});

/** The side panel's title row. */
export const sideTitle = style({
  alignItems: "center",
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

/** The main area: the page above the bottom panel, filling the space between the header and the status bar. */
export const main = style({
  display: "flex",
  flexDirection: "column",
  height: "100dvh",
  minWidth: 0,
});

/** The page the address names, scrolling within its own area. */
export const page = style({
  display: "flex",
  flex: 1,
  flexDirection: "column",
  minHeight: 0,
  minWidth: 0,
  overflow: "auto",
});

/** The bottom panel. */
export const bottomPanel = style({
  backgroundColor: workbench.panel,
  display: "flex",
  flex: "none",
  flexDirection: "column",
  minHeight: 0,
});

/** The rows of the output log, in the monospace face. */
export const outputList = style({
  fontFamily: vars.fontFamilyMonospace,
  fontSize: vars.fontSizes.xs,
  margin: 0,
  padding: `0 ${vars.spacing.sm} ${vars.spacing.sm}`,
  listStyle: "none",
});

/** The status bar along the bottom. */
export const statusBar = style({
  alignItems: "center",
  backgroundColor: workbench.chrome,
  borderTop: `${rem(1)} solid ${workbench.divider}`,
  color: workbench.quiet,
  display: "flex",
  fontSize: vars.fontSizes.xs,
  gap: rem(2),
  overflow: "hidden",
  paddingInline: vars.spacing.xs,
  whiteSpace: "nowrap",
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

/** A status bar item that keeps its whole width when the bar runs short. */
export const keep = style({ flexShrink: 0 });

/** Pushes the status bar's last items to its right end. */
export const statusSpacer = style({ flex: 1 });

/** An item of the status bar that only fits on a wide screen. */
export const wideOnly = style({
  "@media": { [`(max-width: ${em(WIDE_STATUS_PX)})`]: { display: "none" } },
});

/** The dot that shows whether the simulation runs. */
export const runDot = style({
  borderRadius: "50%",
  flex: "none",
  height: rem(RUN_DOT_PX),
  width: rem(RUN_DOT_PX),
  backgroundColor: vars.colors.gray[6],
  selectors: { "&[data-playing]": { backgroundColor: vars.colors.primaryColors.filled } },
});

/** The bottom-right stack of toasts, where the app shows them, lifted clear of the status bar. Mantine renders a stack for every position, so only that one moves; the doubled class outranks the position Mantine gives it. */
export const notifications = style({
  selectors: {
    '&&[data-position="bottom-right"]': {
      bottom: `calc(${rem(STATUS_HEIGHT)} + ${vars.spacing.sm})`,
    },
  },
});

// The workbench is a fixed-viewport application, as an editor is: the document never scrolls, and each pane scrolls inside itself when its content overflows.
globalStyle("html, body", { height: "100%", overflow: "hidden" });

/** A place a page draws into from its own tree: fills the pane it sits in and lays its content out as a column. */
export const slot = style({
  display: "flex",
  flex: 1,
  flexDirection: "column",
  minHeight: 0,
  minWidth: 0,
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

/** The side padding of a model tab, in pixels: the three labels and their padding fit the side panel at its opening width with room for a wider font. */
const TAB_PADDING_PX = 4;

/** The model view's tab list: one row at the side panel's narrowest, so no tab sits alone on a second row, and scrolling sideways where the panel is dragged narrower than its labels. */
export const modelTabList = style({
  // The doubled class outranks the wrapping Mantine gives the list.
  selectors: { "&&": { flexWrap: "nowrap", overflowX: "auto", scrollbarWidth: "none" } },
});

/** A tab of the model view: its label plus an equal share of the row's free space, with less padding than Mantine's, so the three fit the side panel at its narrowest whatever the font's metrics. */
export const modelTab = style({
  // The doubled class outranks the padding Mantine gives a tab.
  selectors: { "&&": { flex: "1 1 auto", paddingInline: rem(TAB_PADDING_PX) } },
});

/** A tab's panel, filling what the tab list leaves and scrolling inside itself. */
export const tabPanel = style({
  display: "flex",
  flex: 1,
  flexDirection: "column",
  minHeight: 0,
  overflow: "auto",
});
