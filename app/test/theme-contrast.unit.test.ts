import {
  DEFAULT_THEME,
  defaultCssVariablesResolver,
  luminance,
  mergeMantineTheme,
} from "@mantine/core";
import { describe, expect, it } from "vitest";
import { PURE_WHITE } from "../src/theme/palette.ts";
import { resolver, theme } from "../src/theme/theme.ts";

const SCHEMES = ["light", "dark"] as const;
/** The least contrast of text: WCAG 2.2 SC 1.4.3 (AA). */
const TEXT_MIN = 4.5;
/** What WCAG adds to each luminance before their ratio, for the light a screen reflects. */
const FLARE = 0.05;
/** A value that is a reference to another variable. */
const REFERENCE = /^var\((--[\w-]+)\)$/u;
/** The variables error text is drawn in: an error under a field, text coloured red, and the workbench's own. */
const ERROR_TEXT = ["--mantine-color-error", "--mantine-color-red-text", "--motes-danger"] as const;
/** The surfaces text is drawn on. */
const SURFACES = [
  "--mantine-color-body",
  "--motes-chrome",
  "--motes-panel",
  "--motes-surface",
  "--motes-surface-subtle",
] as const;
/** The fills of a red button, at rest and under the pointer, which white words are drawn on. */
const RED_FILLS = ["--mantine-color-red-filled", "--mantine-color-red-filled-hover"] as const;

/** The coloured notices, each drawn as Mantine's light variant draws one: words and an icon of a colour on its tint. */
const NOTICES = ["moss", "red", "yellow"] as const;

/**
 * Every CSS variable of the app in a scheme, as Mantine merges them: its own, then the app's over them.
 * @param scheme - The colour scheme.
 * @returns The variables by name.
 */
function variablesOf(scheme: (typeof SCHEMES)[number]): Readonly<Record<string, string>> {
  const whole = mergeMantineTheme(DEFAULT_THEME, theme);
  const [own, app] = [defaultCssVariablesResolver(whole), resolver(whole)];

  return { ...own.variables, ...own[scheme], ...app.variables, ...app[scheme] };
}

/**
 * The colour a variable comes to.
 * @param variables - Every variable.
 * @param name - The variable.
 * @returns The colour, with every reference followed.
 * @throws Error when no variable has the name.
 */
function colourOf(variables: Readonly<Record<string, string>>, name: string): string {
  const value = variables[name];
  if (value === undefined) {
    throw new Error(`there is no variable ${name}`);
  }
  const next = REFERENCE.exec(value)?.[1];

  return next === undefined ? value : colourOf(variables, next);
}

/**
 * The contrast ratio of two colours, as WCAG defines it.
 * @param one - A colour.
 * @param other - Another.
 * @returns The ratio, 1 or more.
 */
function contrast(one: string, other: string): number {
  const [first, second] = [luminance(one) + FLARE, luminance(other) + FLARE];

  return Math.max(first, second) / Math.min(first, second);
}

describe.each(SCHEMES)("the theme's reds in the %s scheme", (scheme) => {
  const variables = variablesOf(scheme);

  it.each(ERROR_TEXT.flatMap((text) => SURFACES.map((surface) => [text, surface] as const)))(
    "%s can be read on %s",
    (text, surface) => {
      expect(
        contrast(colourOf(variables, text), colourOf(variables, surface)),
      ).toBeGreaterThanOrEqual(TEXT_MIN);
    },
  );

  it.each(RED_FILLS)("white can be read on %s", (fill) => {
    expect(contrast(PURE_WHITE, colourOf(variables, fill))).toBeGreaterThanOrEqual(TEXT_MIN);
  });
});

describe.each(SCHEMES)("the theme's notices in the %s scheme", (scheme) => {
  const variables = variablesOf(scheme);

  it.each(NOTICES)("the title of a %s notice can be read on its tint", (colour) => {
    expect(
      contrast(
        colourOf(variables, `--mantine-color-${colour}-light-color`),
        colourOf(variables, `--mantine-color-${colour}-light`),
      ),
    ).toBeGreaterThanOrEqual(TEXT_MIN);
  });
});
