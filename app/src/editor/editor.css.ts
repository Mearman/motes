import { rem } from "@mantine/core";
import { globalStyle, style } from "@vanilla-extract/css";
import { page } from "../page.css.ts";
import { vars, workbench } from "../theme/theme.ts";
import { PHONE_QUERY } from "../theme/touch-targets.css.ts";
import { TOUCH_TARGET_PX } from "../workbench/sizes.ts";

/** The width of the outline of the selected block, and of the block that shows what is selected in another view, in pixels at the workspace's full scale. */
const BLOCK_OUTLINE_PX = 4;
/** The least side of a button of the block search, in pixels: the WCAG 2.2 least target size. */
const SEARCH_TARGET_PX = 24;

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

// The selected block, whatever its shape: Blockly draws a second path over the block's own, which it shows only as a faint glow, through a filter that leaves the path itself out. The path is drawn as the outline instead. Blockly's rule names the workspace by two classes, so this one names it by two and an element, wherever the block is drawn as it is dragged.
globalStyle(`${workspace} .injectionDiv svg .blocklySelected > .blocklyPath.blocklyPathSelected`, {
  fill: "none",
  filter: "none",
  stroke: workbench.selection,
  strokeWidth: rem(BLOCK_OUTLINE_PX),
});

// The block of what is selected in another view: a heavy outline in the text's colour, which stands apart from every block colour and from the selected block's outline, and is told by its weight as well.
globalStyle(`${workspace} [data-linked] > .blocklyPath`, {
  stroke: vars.colors.text,
  strokeWidth: rem(BLOCK_OUTLINE_PX),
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

// The canvas Blockly measures text on is appended to `body` too, outside every landmark: hidden, it still measures, and is no content of the page.
globalStyle(`${page} .blocklyComputeCanvas`, { visibility: "hidden" });

globalStyle(`${page} .blocklyMenuItem`, { color: vars.colors.text });

// The keyboard shortcut a menu item names is Blockly's pale grey otherwise, which is below AA on the menu in the light scheme.
globalStyle(`${page} .blocklyMenuItemContent .blocklyShortcutContainer .blocklyShortcut`, {
  color: workbench.quiet,
});

globalStyle(`${page} .blocklyMenuItemHighlight, ${page} .blocklyMenuItem:hover`, {
  backgroundColor: vars.colors.defaultHover,
});

// The block search's own buttons are as large as their icons.
globalStyle(`${page} .blockly-ws-search button`, {
  backgroundPosition: "center",
  minHeight: rem(SEARCH_TARGET_PX),
  minWidth: rem(SEARCH_TARGET_PX),
  "@media": { [PHONE_QUERY]: { minHeight: rem(TOUCH_TARGET_PX), minWidth: rem(TOUCH_TARGET_PX) } },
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
