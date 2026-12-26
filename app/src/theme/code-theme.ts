import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import type { Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { rem } from "@mantine/core";
import type { MantineColorShade } from "@mantine/core";
import { tags } from "@lezer/highlight";
import { CURRENT_ITEM } from "./floating.css.ts";
import { TARGET_MIN_PX, vars, workbench } from "./theme.ts";

/** A colour scheme the code view is drawn in. */
export type CodeScheme = "dark" | "light";

/** The shade of each hue that code is coloured in, per scheme: dark enough on the light body and light enough on the dark one for AA contrast. */
const SHADE: Readonly<
  Record<CodeScheme, { readonly ink: MantineColorShade; readonly quiet: MantineColorShade }>
> = {
  dark: { ink: 3, quiet: 5 },
  light: { ink: 9, quiet: 7 },
};

/**
 * The highlighting of code in a scheme: Mantine's hues at the scheme's shade, so code reads in the app's own colours and every token keeps AA contrast with the editor's background.
 * @param scheme - The colour scheme.
 * @returns The highlight style.
 */
function highlightOf(scheme: CodeScheme): HighlightStyle {
  const { ink, quiet } = SHADE[scheme];
  const { colors } = vars;

  return HighlightStyle.define([
    { color: colors.grape[ink], tag: [tags.keyword, tags.modifier, tags.controlKeyword] },
    { color: colors.violet[ink], tag: [tags.definitionKeyword, tags.moduleKeyword] },
    {
      color: colors.primaryColors[ink],
      tag: [tags.string, tags.special(tags.string), tags.regexp],
    },
    { color: colors.pink[ink], tag: [tags.number, tags.bool, tags.null, tags.atom] },
    {
      color: colors.blue[ink],
      tag: [tags.function(tags.variableName), tags.function(tags.propertyName)],
    },
    { color: colors.teal[ink], tag: [tags.typeName, tags.className, tags.namespace] },
    { color: colors.indigo[ink], tag: [tags.propertyName, tags.attributeName] },
    { color: colors.cyan[ink], tag: [tags.definition(tags.variableName)] },
    { color: colors.gray[quiet], fontStyle: "italic", tag: [tags.comment, tags.docComment] },
    { color: colors.gray[quiet], tag: [tags.punctuation, tags.bracket, tags.operator] },
    { color: colors.red[ink], tag: tags.invalid },
    { fontWeight: "700", tag: tags.strong },
    { fontStyle: "italic", tag: tags.emphasis },
  ]);
}

/** The highlight style of each scheme, made once. */
const HIGHLIGHT: Readonly<Record<CodeScheme, HighlightStyle>> = {
  dark: highlightOf("dark"),
  light: highlightOf("light"),
};

/** The space CodeMirror leaves before a line's text, in pixels, which the rule down a marked line's edge is drawn in, so marking a line does not move its text. */
const LINE_PAD_PX = 6;
/** The width of the rule down a marked line's edge, in pixels. */
const LINKED_RULE_PX = 3;

/**
 * The code view's chrome, from the theme's tokens: the body, panel and divider colours of the workbench, the primary colour for the cursor and the selection, and the monospace face, all as CSS variables, so the same rules follow either scheme.
 * @param scheme - The colour scheme, which CodeMirror's own dark defaults key on.
 * @returns The editor theme.
 */
const TOOLTIP_PAD_Y_PX = 4;

function chromeOf(scheme: CodeScheme): Extension {
  const border = `${rem(1)} solid ${workbench.divider}`;

  return EditorView.theme(
    {
      "&": {
        backgroundColor: workbench.surface,
        color: vars.colors.text,
        fontSize: vars.fontSizes.sm,
        height: "100%",
      },
      "&.cm-focused": {
        outline: `${rem(2)} solid ${vars.colors.primaryColors.filled}`,
        outlineOffset: `calc(-1 * ${rem(2)})`,
      },
      "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection": {
        backgroundColor: vars.colors.primaryColors.lightHover,
      },
      ".cm-activeLine": { backgroundColor: vars.colors.defaultHover },
      ".cm-activeLineGutter": {
        backgroundColor: vars.colors.defaultHover,
        color: vars.colors.text,
      },
      ".cm-button": {
        backgroundColor: vars.colors.default,
        backgroundImage: "none",
        border: `${rem(1)} solid ${vars.colors.defaultBorder}`,
        borderRadius: vars.radius.xs,
        color: vars.colors.defaultColor,
      },
      ".cm-button:active": { backgroundColor: vars.colors.defaultHover, backgroundImage: "none" },
      ".cm-content": {
        caretColor: vars.colors.primaryColors.filled,
        fontFamily: vars.fontFamilyMonospace,
        paddingBlock: vars.spacing.xs,
      },
      ".cm-cursor, .cm-dropCursor": { borderLeftColor: vars.colors.primaryColors.filled },
      // Where a problem was found, which CodeMirror fades until it is below AA contrast.
      ".cm-diagnosticSource": { opacity: "1" },
      ".cm-foldPlaceholder": {
        backgroundColor: vars.colors.defaultHover,
        border,
        borderRadius: vars.radius.xs,
        color: workbench.quiet,
        paddingInline: vars.spacing.xs,
      },
      ".cm-gutterElement": {
        fontVariantNumeric: "tabular-nums",
        paddingInline: vars.spacing.xs,
      },
      ".cm-gutters": {
        backgroundColor: workbench.panel,
        borderRight: border,
        color: workbench.quiet,
        fontFamily: vars.fontFamilyMonospace,
      },
      // The lines of what is selected in another view: a rule down their edge as well as the tint, so they are not told by colour alone and stay marked in forced colours.
      ".cm-linkedLine": {
        backgroundColor: vars.colors.primaryColors.light,
        borderInlineStart: `${rem(LINKED_RULE_PX)} solid ${vars.colors.primaryColors.filled}`,
        paddingInlineStart: rem(LINE_PAD_PX - LINKED_RULE_PX),
      },
      ".cm-matchingBracket, &.cm-focused .cm-matchingBracket": {
        backgroundColor: vars.colors.primaryColors.light,
        outline: `${rem(1)} solid ${vars.colors.primaryColors.filled}`,
      },
      ".cm-panel [name=close]": { minHeight: rem(TARGET_MIN_PX), minWidth: rem(TARGET_MIN_PX) },
      ".cm-panel.cm-panel-lint ul [aria-selected], .cm-panel.cm-panel-lint ul:focus [aria-selected]":
        CURRENT_ITEM,
      ".cm-panels": { backgroundColor: workbench.panel, color: vars.colors.text },
      ".cm-panels.cm-panels-bottom": { borderTop: border },
      ".cm-panels.cm-panels-top": { borderBottom: border },
      ".cm-scroller": {
        fontFamily: vars.fontFamilyMonospace,
        lineHeight: vars.lineHeights.md,
        scrollbarColor: `${workbench.scrollbarThumb} transparent`,
        scrollbarWidth: "thin",
      },
      ".cm-searchMatch": {
        backgroundColor: vars.colors.yellow.light,
        outline: `${rem(1)} solid ${vars.colors.yellow.filled}`,
      },
      ".cm-searchMatch.cm-searchMatch-selected": { backgroundColor: vars.colors.yellow.lightHover },
      ".cm-selectionMatch": { backgroundColor: vars.colors.primaryColors.light },
      ".cm-textfield": {
        backgroundColor: workbench.surface,
        border: `${rem(1)} solid ${vars.colors.defaultBorder}`,
        color: vars.colors.text,
      },
      ".cm-textfield::placeholder": { color: workbench.quiet, opacity: "1" },
      ".cm-tooltip": {
        backgroundColor: workbench.surface,
        border,
        borderRadius: vars.radius.md,
        boxShadow: vars.shadows.md,
        color: vars.colors.text,
        padding: `${rem(TOOLTIP_PAD_Y_PX)} ${vars.spacing.xs}`,
      },
      ".cm-tooltip-autocomplete > ul > li[aria-selected]": CURRENT_ITEM,
    },
    { dark: scheme === "dark" },
  );
}

/**
 * The code view's theme in a colour scheme: its chrome from the workbench's tokens and the scheme's highlighting. The view swaps it through a compartment when the scheme changes, keeping its text, selection and undo history.
 * @param scheme - The colour scheme.
 * @returns The extension.
 */
export function codeTheme(scheme: CodeScheme): Extension {
  return [chromeOf(scheme), syntaxHighlighting(HIGHLIGHT[scheme])];
}
