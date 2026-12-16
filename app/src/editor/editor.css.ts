import { rem } from "@mantine/core";
import { globalStyle, style } from "@vanilla-extract/css";
import { page } from "../page.css.ts";
import { vars, workbench } from "../theme/theme.ts";

/** The least height of a view of the program, in pixels: enough for the toolbox's categories and a few blocks. */
const VIEW_MIN_PX = 240;
/** The pane width below which the split view stacks its two views, in pixels. */
const SPLIT_STACK_PX = 720;

/** The editor fills its pane: the bar above the views. Blockly layers its toolbox and scrollbars with z-index; isolating the editor keeps those layers inside it, so nothing of the editor draws over the page's own notices. */
export const editor = style({
  containerType: "inline-size",
  display: "flex",
  flex: 1,
  flexDirection: "column",
  gap: vars.spacing.xs,
  isolation: "isolate",
  minHeight: 0,
});

/** The bar above the views: the view switch, the language and the syntax status. */
export const bar = style({
  alignItems: "center",
  display: "flex",
  flexWrap: "wrap",
  gap: vars.spacing.xs,
});

/** The editor's width in pixels below which the syntax status shows as an icon and a count, so it keeps to the view switch's row: the switch and the status's text, "No syntax errors", need about this much side by side. */
const STATUS_FULL_PX = 400;
const STATUS_COMPACT = `(max-width: ${String(STATUS_FULL_PX)}px)`;
/** The space between the status's icon and its count or text, in pixels: as tight as the view switch's icon and label. */
const STATUS_GAP_PX = 4;

/** The syntax status, at the bar's far end: an icon, the count of errors in a narrow editor, and the text, which a narrow editor gives only to assistive technology and the tooltip. */
export const status = style({
  alignItems: "center",
  display: "flex",
  flexShrink: 0,
  gap: rem(STATUS_GAP_PX),
  marginInlineStart: "auto",
});

/** The count of syntax errors, drawn only in a narrow editor, where the text is not. */
export const statusCount = style({
  "@container": { [STATUS_COMPACT]: { display: "inline" } },
  display: "none",
});

/** The status's text, drawn in a wide editor and read by assistive technology in a narrow one. */
export const statusText = style({
  "@container": {
    [STATUS_COMPACT]: {
      clipPath: "inset(50%)",
      height: 1,
      overflow: "hidden",
      position: "absolute",
      whiteSpace: "nowrap",
      width: 1,
    },
  },
});

/** The views of the program, one or two side by side. */
export const panes = style({
  display: "grid",
  flex: 1,
  gap: vars.spacing.xs,
  gridTemplateColumns: "minmax(0, 1fr)",
  minHeight: rem(VIEW_MIN_PX),
  selectors: { '&[data-view="split"]': { gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)" } },
  "@container": {
    [`(max-width: ${String(SPLIT_STACK_PX)}px)`]: {
      selectors: { '&[data-view="split"]': { gridTemplateColumns: "minmax(0, 1fr)" } },
    },
  },
});

/** One view's frame. Clipped rather than hidden, so focusing or scrolling to a block never scrolls the pane itself and slides the workspace under the tools. */
export const pane = style({
  border: `${rem(1)} solid ${workbench.divider}`,
  borderRadius: vars.radius.md,
  display: "flex",
  flexDirection: "column",
  minHeight: rem(VIEW_MIN_PX),
  minWidth: 0,
  overflow: "clip",
  selectors: { "&[hidden]": { display: "none" } },
});

/** The block view: its tools above the workspace. */
export const blocksView = style({
  display: "flex",
  flex: 1,
  flexDirection: "column",
  minHeight: 0,
});

/** The block view's tools, on the panel's colour. */
export const tools = style({
  alignItems: "center",
  backgroundColor: workbench.panel,
  borderBottom: `${rem(1)} solid ${workbench.divider}`,
  display: "flex",
  gap: rem(2),
  padding: `${rem(2)} ${vars.spacing.xs}`,
});

const DIVIDER_HEIGHT_PX = 16;
const MARGIN_INLINE_PX = 4;
const LIST_GAP_PX = 6;
const LIST_MAX_H_PX = 220;
const LIST_MAX_W_PX = 340;
const ITEM_PAD_Y_PX = 4;

/** Subtle hairline divider separating logical toolbar action groups. */
export const toolDivider = style({
  backgroundColor: workbench.divider,
  flex: "none",
  height: rem(DIVIDER_HEIGHT_PX),
  marginInline: rem(MARGIN_INLINE_PX),
  width: rem(1),
});

/** List of diagnostics inside the editor's problems popover. */
export const diagnosticList = style({
  display: "flex",
  flexDirection: "column",
  gap: rem(LIST_GAP_PX),
  listStyle: "none",
  margin: 0,
  maxHeight: rem(LIST_MAX_H_PX),
  maxWidth: rem(LIST_MAX_W_PX),
  overflow: "auto",
  padding: 0,
});

export const diagnosticItem = style({
  backgroundColor: workbench.surfaceSubtle,
  border: `${rem(1)} solid ${workbench.borderSubtle}`,
  borderRadius: vars.radius.sm,
  fontSize: vars.fontSizes.xs,
  padding: `${rem(ITEM_PAD_Y_PX)} ${vars.spacing.xs}`,
});

/** The workspace's frame, which the cue that there are blocks past the right edge is laid over. */
export const workspaceFrame = style({
  display: "flex",
  flex: "1 1 0",
  minHeight: 0,
  position: "relative",
});

/** How long the workspace's scrollbars take to fade in or out, in milliseconds. */
const SCROLLBAR_FADE_MS = 120;

// The workspace's scrollbars are drawn over its blocks, so at rest they would cross the words of the blocks along its foot and its right edge; as a system's overlay scrollbars do, they show while the pointer is over the workspace or it has focus, and the cue along the right edge says there is more at rest.
globalStyle(`${workspaceFrame}:not(:hover):not(:focus-within) .blocklyScrollbarHandle`, {
  opacity: 0,
});

globalStyle(`${workspaceFrame} .blocklyScrollbarHandle`, {
  transition: `opacity ${String(SCROLLBAR_FADE_MS)}ms ease-out`,
  "@media": { "(prefers-reduced-motion: reduce)": { transition: "none" } },
});

/** The notice over the workspace while its blocks are drawn, centred on the panel's colour: the workspace under it is hidden until whole. */
export const drawing = style({
  alignItems: "center",
  backgroundColor: workbench.panel,
  bottom: 0,
  display: "flex",
  flexDirection: "column",
  gap: vars.spacing.sm,
  justifyContent: "center",
  left: 0,
  position: "absolute",
  right: 0,
  top: 0,
});

/** The width of the cue's fade, in pixels. */
const CUE_WIDTH_PX = 24;

/** A fade along the workspace's right edge while blocks lie past it: a block cut by the edge reads as continuing, and the scrollbar, shown while the pointer is over the workspace, shows how far. It is drawn from the quiet text colour, so it shows on the light and the dark workspace. */
export const moreToRight = style({
  background: `linear-gradient(to left, color-mix(in srgb, ${workbench.quiet} 45%, transparent), transparent)`,
  bottom: 0,
  pointerEvents: "none",
  position: "absolute",
  right: 0,
  top: 0,
  width: rem(CUE_WIDTH_PX),
});

/** Blockly sizes its workspace from this box, so it has a definite size of its own rather than one resolved from a percentage, which some engines leave at zero. */
export const workspace = style({
  flex: "1 1 0",
  minHeight: 0,
  overflow: "clip",
  position: "relative",
});

globalStyle(`${workspace} .injectionDiv`, { overflow: "clip" });

globalStyle(`${workspace} .blocklyToolbox, ${workspace} .blocklyToolboxDiv`, {
  borderInlineEnd: `${rem(1)} solid ${workbench.divider}`,
});

/** The code view, filling its frame. */
export const codeView = style({
  flex: 1,
  minHeight: 0,
});

globalStyle(`${codeView} .cm-editor`, { height: "100%" });

// Blockly draws its fields, comments, menus and tooltips as HTML and SVG outside its theme's reach; these rules give them the workbench's colours, through variables that follow the scheme. The page class, which the app puts on `html` and `body`, scopes them and raises them above the rules Blockly injects when a workspace is made; its menus, tooltips and comment editors are appended to `body`, outside the workspace's own element.
globalStyle(`${page} .blocklyHtmlInput`, {
  backgroundColor: vars.colors.body,
  // Blockly sets the editor's text colour inline, from the block's, which is a dark blue-grey that is unreadable on the dark scheme's body.
  color: `${vars.colors.text} !important`,
  fontFamily: vars.fontFamilyMonospace,
});

globalStyle(`${page} .blocklyWidgetDiv .blocklyMenu, ${page} .blocklyDropDownDiv`, {
  backgroundColor: vars.colors.body,
  borderColor: workbench.divider,
  boxShadow: vars.shadows.md,
  color: vars.colors.text,
});

globalStyle(`${page} .blocklyMenuItem`, { color: vars.colors.text });

// The keyboard shortcut a menu item names is Blockly's pale grey otherwise, which is below AA on the menu in the light scheme.
globalStyle(`${page} .blocklyMenuItemContent .blocklyShortcutContainer .blocklyShortcut`, {
  color: workbench.quiet,
});

globalStyle(`${page} .blocklyMenuItemHighlight, ${page} .blocklyMenuItem:hover`, {
  backgroundColor: vars.colors.defaultHover,
});

globalStyle(`${page} .blocklyTooltipDiv`, {
  backgroundColor: vars.colors.body,
  border: `${rem(1)} solid ${workbench.divider}`,
  boxShadow: vars.shadows.sm,
  color: vars.colors.text,
});

globalStyle(`${page} .blocklyComment .blocklyCommentTextarea, ${page} .blocklyCommentTextarea`, {
  backgroundColor: vars.colors.yellow[0],
  color: vars.colors.dark[9],
});

globalStyle(`${page} .blocklyComment .blocklyCommentTopbarBackground`, {
  fill: vars.colors.yellow[2],
});

// The toolbox's categories are set in the app's type scale, as its other lists are, rather than Blockly's larger default.
globalStyle(`${workspace} .blocklyToolboxCategoryLabel, ${workspace} .blocklyTreeLabel`, {
  fontFamily: vars.fontFamily,
  fontSize: vars.fontSizes.sm,
});

globalStyle(
  `${page} .blocklyTreeRow:focus-visible, ${page} .blocklyToolboxCategory:focus-visible`,
  {
    outline: `${rem(2)} solid ${vars.colors.primaryColors.filled}`,
  },
);

globalStyle(`${workspace} .blocklyMainBackground`, { stroke: "none" });
