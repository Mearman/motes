import { rem } from "@mantine/core";
import { globalStyle, style } from "@vanilla-extract/css";
import { page } from "../page.css.ts";
import { CURRENT_ITEM } from "../theme/floating.css.ts";
import { BLOCK_ICONS } from "../theme/palette.ts";
import { vars, workbench } from "../theme/theme.ts";
import { PHONE_QUERY } from "../theme/touch-targets.css.ts";
import { TOUCH_TARGET_PX } from "../workbench/sizes.ts";

/** The width of the outline of the selected block, and of the block that shows what is selected in another view, in pixels at the workspace's full scale. */
const BLOCK_OUTLINE_PX = 4;
/** The least side of the buttons Blockly draws, in the block search and on a toast, in pixels: the WCAG 2.2 least target size. */
const BUTTON_TARGET_PX = 24;
/** The tick of a dropdown's chosen item, in pixels: the thickness of its lines, its sides before it is turned, and how far it stands into the item's left padding. */
const TICK_LINE_PX = 2;
const TICK_WIDTH_PX = 6;
const TICK_HEIGHT_PX = 12;
const TICK_INSET_PX = 18;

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

/** The height of the bar along the top of the workspace, in pixels. */
const DRAWING_BAR_PX = 3;

/** The bar along the top edge of the workspace that fills while the blocks below the first screen are drawn, over no block a reader reads and out of the pointer's way. */
export const drawingRest = style({
  left: 0,
  pointerEvents: "none",
  position: "absolute",
  right: 0,
  top: 0,
});

/** The bar itself, as wide as the workspace. */
export const drawingRestBar = style({
  height: rem(DRAWING_BAR_PX),
  // A browser drawing in the user's own colours takes every fill away, which is all a bar is.
  "@media": { "(forced-colors: active)": { forcedColorAdjust: "none" } },
});

/** The words that say what the bar is, for a screen reader: there is no room for them in a bar, and over the blocks they would cover some. */
export const drawingRestWords = style({
  clipPath: "inset(50%)",
  height: rem(1),
  overflow: "hidden",
  position: "absolute",
  whiteSpace: "nowrap",
  width: rem(1),
});

/** The notice over the workspace while the blocks of the first screen are drawn, centred on the panel's colour: the workspace under it is hidden until they are. */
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

// The block last selected, which Blockly lets go of while the keyboard is on a control elsewhere on the page or during a pinch: Blockly takes its own outline away, so the block's path carries it.
globalStyle(`${workspace} [data-put-down] > .blocklyPath`, {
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

globalStyle(`${page} .blocklyMenuItem.blocklyMenuItemDisabled`, { color: vars.colors.dimmed });

// The item the keys or the pointer are on, marked as the current item of the app's own lists is. Blockly's mark is the only one: it follows the pointer too, so an item the pointer was left on is not marked beside the one the keys have moved to.
globalStyle(`${page} .blocklyMenuItem.blocklyMenuItemHighlight`, CURRENT_ITEM);

// Blockly's renderer sets the words of a dropdown's items white, on the element inside the item and by four classes, for a list on its block's colour; they take their item's colour, as a menu's do.
globalStyle(
  `${page} .blocklyDropDownDiv .blocklyMenu .blocklyMenuItem .blocklyMenuItemContent, ${page} .blocklyMenuItemHighlight .blocklyMenuItemContent .blocklyShortcutContainer .blocklyShortcut`,
  { color: "inherit" },
);

// The keyboard shortcut a menu item names is Blockly's pale grey otherwise, which is below AA on the menu in the light scheme.
globalStyle(`${page} .blocklyMenuItemContent .blocklyShortcutContainer .blocklyShortcut`, {
  color: workbench.quiet,
});

// The tick of a dropdown's chosen item is a black picture of Blockly's, unseen on the dark scheme's list and dim on the filled item: two edges of a box in the item's own colour, turned, are a tick in either.
globalStyle(`${page} .blocklyMenuItemSelected .blocklyMenuItemCheckbox`, {
  background: "none",
  borderColor: "currentcolor",
  borderStyle: "solid",
  borderWidth: `0 ${rem(TICK_LINE_PX)} ${rem(TICK_LINE_PX)} 0`,
  boxSizing: "border-box",
  height: rem(TICK_HEIGHT_PX),
  marginLeft: rem(-TICK_INSET_PX),
  transform: "rotate(45deg)",
  width: rem(TICK_WIDTH_PX),
});

// The hint in the block search's box is the browser's own grey otherwise, which differs between browsers and is below AA in one scheme or the other.
globalStyle(`${page} .blockly-ws-search-input input::placeholder`, {
  color: workbench.quiet,
  opacity: 1,
});

// The block search's own buttons are as large as their icons.
globalStyle(`${page} .blockly-ws-search button`, {
  backgroundPosition: "center",
  minHeight: rem(BUTTON_TARGET_PX),
  minWidth: rem(BUTTON_TARGET_PX),
  "@media": { [PHONE_QUERY]: { minHeight: rem(TOUCH_TARGET_PX), minWidth: rem(TOUCH_TARGET_PX) } },
});

globalStyle(`${page} .blocklyTooltipDiv`, {
  backgroundColor: vars.colors.body,
  border: `${rem(1)} solid ${workbench.divider}`,
  boxShadow: vars.shadows.sm,
  color: vars.colors.text,
});

// What Blockly says of a key pressed in the workspace, such as that a block was copied: black words on white otherwise, whatever the scheme.
globalStyle(`${page} .blocklyToast`, {
  backgroundColor: vars.colors.body,
  border: `${rem(1)} solid ${workbench.divider}`,
  borderRadius: vars.radius.md,
  boxShadow: vars.shadows.md,
  color: vars.colors.text,
});

globalStyle(`${page} .blocklyToast .blocklyToastCloseButton`, {
  color: "inherit",
  minHeight: rem(BUTTON_TARGET_PX),
  minWidth: rem(BUTTON_TARGET_PX),
});

// Blockly draws a bubble in its block's colour behind a light that washes it out, under grey words, so how the two contrast differs from block to block and is below AA on some: a bubble of words is on the scheme's own surface instead, as a tooltip is.
globalStyle(`${workspace} .blocklyTextBubble .blocklyEmboss`, { filter: "none" });

globalStyle(
  `${workspace} .blocklyTextBubble .blocklyBubbleTail, ${workspace} .blocklyTextBubble .blocklyEmboss .blocklyDraggable`,
  { fill: vars.colors.body, stroke: workbench.divider },
);

globalStyle(
  `${page} ${workspace} .blocklyBubble.blocklyTextBubble .blocklyText.blocklyBubbleText`,
  {
    fill: vars.colors.text,
  },
);

// A comment is written on a yellow note in either scheme, so its words are dark in both: left to the browser, they are drawn white in the dark scheme.
globalStyle(`${page} .blocklyTextInputBubble .blocklyTextarea`, {
  backgroundColor: vars.colors.yellow[0],
  color: vars.colors.dark[9],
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

// The icon of a warning or a comment is Blockly's plain blue otherwise, faded until the pointer is on it, which is lost on the darker blocks.
globalStyle(`${workspace} .blocklyIconGroup:not(:hover):not(:focus)`, { opacity: 1 });

globalStyle(`${workspace} .blocklyWarningIcon .blocklyIconShape`, {
  fill: BLOCK_ICONS.warning.fill,
  stroke: BLOCK_ICONS.warning.mark,
});
globalStyle(`${workspace} .blocklyWarningIcon .blocklyIconSymbol`, {
  fill: BLOCK_ICONS.warning.mark,
});
globalStyle(`${workspace} .blocklyCommentIcon .blocklyIconShape`, {
  fill: BLOCK_ICONS.comment.fill,
  stroke: BLOCK_ICONS.comment.mark,
});
globalStyle(`${workspace} .blocklyCommentIcon .blocklyIconSymbol`, {
  fill: BLOCK_ICONS.comment.mark,
});
