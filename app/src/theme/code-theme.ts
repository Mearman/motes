import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import type { Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { darken, DEFAULT_THEME, rem } from "@mantine/core";
import type { MantineColorsTuple } from "@mantine/core";
import { tags } from "@lezer/highlight";
import { CURRENT_ITEM } from "./floating.css.ts";
import { moss } from "./palette.ts";
import { TARGET_MIN_PX } from "../workbench/sizes.ts";
import { vars, workbench } from "./theme.ts";

/** A colour scheme the code view is drawn in. */
export type CodeScheme = "dark" | "light";

/** The hues code is coloured in, by what they colour. */
type CodeHue =
  "blue" | "cyan" | "grape" | "gray" | "indigo" | "pink" | "primary" | "red" | "teal" | "violet";

/** How much darker than a hue's darkest shade code is drawn in the light scheme, as a share of the colour: the darkest shade of the lighter hues, teal above all, is below AA contrast on the fill of selected text. */
const LIGHT_DEEPEN = 0.2;
/** The shades code is coloured in: light enough on the dark body for AA contrast, and the darkest, deepened, on the light one. */
const INK = { dark: 3, light: 9 } as const;
/** The shades of grey comments and punctuation are drawn in. */
const QUIET = { dark: 5, light: 7 } as const;

/**
 * The colours code is drawn in, in a scheme. Each keeps AA contrast on the editor's background and on every fill of {@link CODE_FILLS}.
 * @param scheme - The colour scheme.
 * @returns The colour of each hue.
 */
export function codeColours(scheme: CodeScheme): Readonly<Record<CodeHue, string>> {
  const { colors } = DEFAULT_THEME;
  const ink = (shades: MantineColorsTuple): string =>
    scheme === "light" ? darken(shades[INK.light], LIGHT_DEEPEN) : shades[INK.dark];

  return {
    blue: ink(colors.blue),
    cyan: ink(colors.cyan),
    grape: ink(colors.grape),
    gray: colors.gray[QUIET[scheme]],
    indigo: ink(colors.indigo),
    pink: ink(colors.pink),
    primary: ink(moss),
    red: ink(colors.red),
    teal: ink(colors.teal),
    violet: ink(colors.violet),
  };
}

/** The fills the editor draws behind code, over its background. */
export const CODE_FILLS = {
  activeLine: vars.colors.defaultHover,
  /** The passage the chosen problem of the problems panel is about. */
  chosenProblem: workbench.codeMark,
  found: workbench.codeMark,
  linked: vars.colors.primaryColors.light,
  selection: vars.colors.primaryColors.lightHover,
} as const;

/**
 * The highlighting of code in a scheme, so code reads in the app's own hues.
 * @param scheme - The colour scheme.
 * @returns The highlight style.
 */
function highlightOf(scheme: CodeScheme): HighlightStyle {
  const colours = codeColours(scheme);

  return HighlightStyle.define([
    { color: colours.grape, tag: [tags.keyword, tags.modifier, tags.controlKeyword] },
    { color: colours.violet, tag: [tags.definitionKeyword, tags.moduleKeyword] },
    {
      color: colours.primary,
      tag: [tags.string, tags.special(tags.string), tags.regexp],
    },
    { color: colours.pink, tag: [tags.number, tags.bool, tags.null, tags.atom] },
    {
      color: colours.blue,
      tag: [tags.function(tags.variableName), tags.function(tags.propertyName)],
    },
    { color: colours.teal, tag: [tags.typeName, tags.className, tags.namespace] },
    { color: colours.indigo, tag: [tags.propertyName, tags.attributeName] },
    { color: colours.cyan, tag: [tags.definition(tags.variableName)] },
    { color: colours.gray, fontStyle: "italic", tag: [tags.comment, tags.docComment] },
    { color: colours.gray, tag: [tags.punctuation, tags.bracket, tags.operator] },
    { color: colours.red, tag: tags.invalid },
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
/** The width of the line round the match a search is at, in pixels. */
const CURRENT_MATCH_LINE_PX = 2;

const TOOLTIP_PAD_Y_PX = 4;

/**
 * The code view's chrome, from the theme's tokens: the body, panel and divider colours of the workbench, the primary colour for the cursor and the selection, and the monospace face, all as CSS variables, so the same rules follow either scheme.
 * @param scheme - The colour scheme, which CodeMirror's own dark defaults key on.
 * @returns The editor theme.
 */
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
        backgroundColor: CODE_FILLS.selection,
      },
      ".cm-activeLine": { backgroundColor: CODE_FILLS.activeLine },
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
        backgroundColor: CODE_FILLS.linked,
        borderInlineStart: `${rem(LINKED_RULE_PX)} solid ${vars.colors.primaryColors.filled}`,
        paddingInlineStart: rem(LINE_PAD_PX - LINKED_RULE_PX),
      },
      ".cm-lintRange-active, &.cm-editor .cm-lintRange-active": {
        backgroundColor: CODE_FILLS.chosenProblem,
      },
      ".cm-matchingBracket, &.cm-focused .cm-matchingBracket": {
        backgroundColor: CODE_FILLS.linked,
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
        backgroundColor: CODE_FILLS.found,
        outline: `${rem(1)} solid ${vars.colors.yellow.filled}`,
      },
      // The match the search is at: a thicker line round it, which leaves its words as readable as every other match's.
      ".cm-searchMatch.cm-searchMatch-selected": {
        backgroundColor: CODE_FILLS.found,
        outlineWidth: rem(CURRENT_MATCH_LINE_PX),
      },
      ".cm-selectionMatch": { backgroundColor: CODE_FILLS.linked },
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
