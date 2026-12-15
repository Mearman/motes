import { globalStyle, style } from "@vanilla-extract/css";

/**
 * The class the app puts on the document's `html` and `body` elements as it starts, so that every rule which must reach the page, or the elements a library appends to `body` outside the app's own tree (Blockly's menus, tooltips and comment editors), is written below an app class like every other global rule.
 */
export const page = style({});

// The workbench is a fixed-viewport application, as an editor is: the document never scrolls, and each pane scrolls inside itself when its content overflows.
globalStyle(page, { height: "100%", overflow: "hidden" });
