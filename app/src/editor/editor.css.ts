import { rem } from "@mantine/core";
import { globalStyle, style } from "@vanilla-extract/css";
import { vars, workbench } from "../theme/theme.ts";

/** The least height of a view of the program, in pixels: enough for the toolbox's categories and a few blocks. */
const VIEW_MIN_PX = 240;
/** The pane width below which the split view stacks its two views, in pixels. */
const SPLIT_STACK_PX = 720;

/** The editor fills its pane: the bar above the views. Blockly layers its toolbox, scrollbars and minimap with z-index; isolating the editor keeps those layers inside it, so nothing of the editor draws over the page's own notices. */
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

/** The syntax status, at the bar's far end. */
export const status = style({
  marginInlineStart: "auto",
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
  padding: rem(2),
});

/** Blockly sizes its workspace from this box, so it has a definite size of its own rather than one resolved from a percentage, which some engines leave at zero. The minimap is placed inside it. */
export const workspace = style({
  flex: "1 1 0",
  minHeight: 0,
  overflow: "clip",
  position: "relative",
});

globalStyle(`${workspace} .injectionDiv`, { overflow: "clip" });

/** The code view, filling its frame. */
export const codeView = style({
  flex: 1,
  minHeight: 0,
});

globalStyle(`${codeView} .cm-editor`, { height: "100%" });

// Blockly draws its fields, comments, menus and tooltips as HTML and SVG outside its theme's reach; these rules give them the workbench's colours, through variables that follow the scheme. `body` raises them above the rules Blockly injects when a workspace is made.
globalStyle("body .blocklyHtmlInput", {
  backgroundColor: vars.colors.body,
  color: vars.colors.text,
  fontFamily: vars.fontFamilyMonospace,
});

globalStyle("body .blocklyWidgetDiv .blocklyMenu, body .blocklyDropDownDiv", {
  backgroundColor: vars.colors.body,
  borderColor: workbench.divider,
  boxShadow: vars.shadows.md,
  color: vars.colors.text,
});

globalStyle("body .blocklyMenuItem", { color: vars.colors.text });

globalStyle("body .blocklyMenuItemHighlight, body .blocklyMenuItem:hover", {
  backgroundColor: vars.colors.defaultHover,
});

globalStyle("body .blocklyTooltipDiv", {
  backgroundColor: vars.colors.body,
  border: `${rem(1)} solid ${workbench.divider}`,
  boxShadow: vars.shadows.sm,
  color: vars.colors.text,
});

globalStyle("body .blocklyComment .blocklyCommentTextarea, body .blocklyCommentTextarea", {
  backgroundColor: vars.colors.yellow[0],
  color: vars.colors.dark[9],
});

globalStyle("body .blocklyComment .blocklyCommentTopbarBackground", {
  fill: vars.colors.yellow[2],
});

globalStyle("body .blocklyTreeRow:focus-visible, body .blocklyToolboxCategory:focus-visible", {
  outline: `${rem(2)} solid ${vars.colors.primaryColors.filled}`,
});

globalStyle(`${workspace} .blocklyMainBackground`, { stroke: "none" });

// The minimap's plugin paints its background white whatever the theme; it takes the panel's colour and an outline, so it reads as a pane of the workbench in either scheme.
globalStyle(`${workspace} .blockly-minimap .blocklyMainBackground`, {
  fill: workbench.panel,
  stroke: workbench.divider,
});

// Only the minimap's box takes a background: its injection holds more than one SVG layer stacked over the blocks, and a background on those hid the miniature.
globalStyle(`${workspace} .blockly-minimap`, {
  backgroundColor: workbench.panel,
  borderRadius: vars.radius.sm,
  boxShadow: vars.shadows.sm,
});
