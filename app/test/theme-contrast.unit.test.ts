import {
  DEFAULT_THEME,
  defaultCssVariablesResolver,
  luminance,
  mergeMantineTheme,
} from "@mantine/core";
import { describe, expect, it } from "vitest";
import { CODE_FILLS, codeColours } from "../src/theme/code-theme.ts";
import { BLOCK_ICONS, PURE_WHITE } from "../src/theme/palette.ts";
import { BLOCKS_THEMES } from "../src/theme/blockly-theme.ts";
import { resolver, theme } from "../src/theme/theme.ts";

const SCHEMES = ["light", "dark"] as const;
/** The least contrast of text: WCAG 2.2 SC 1.4.3 (AA). */
const TEXT_MIN = 4.5;
/** The least contrast of what tells a control's state: WCAG 2.2 SC 1.4.11. */
const SHAPE_MIN = 3;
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

  return resolved(variables, value);
}

/**
 * The colour a value comes to.
 * @param variables - Every variable.
 * @param value - A colour, or a reference to a variable.
 * @returns The colour, with every reference followed.
 */
function resolved(variables: Readonly<Record<string, string>>, value: string): string {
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

  it.each(NOTICES.flatMap((colour) => ["light", "light-hover"].map((tint) => [colour, tint])))(
    "%s words can be read on its %s tint",
    (colour, tint) => {
      expect(
        contrast(
          colourOf(variables, `--mantine-color-${colour}-light-color`),
          colourOf(variables, `--mantine-color-${colour}-${tint}`),
        ),
      ).toBeGreaterThanOrEqual(TEXT_MIN);
    },
  );
});

describe.each(SCHEMES)("the theme's switches in the %s scheme", (scheme) => {
  const variables = variablesOf(scheme);

  it.each(["--motes-switch-track", "--motes-switch-raised"])(
    "the edge of the selected item stands out from %s",
    (fill) => {
      expect(
        contrast(colourOf(variables, "--motes-switch-edge"), colourOf(variables, fill)),
      ).toBeGreaterThanOrEqual(SHAPE_MIN);
    },
  );
});

describe.each(SCHEMES)("code in the %s scheme", (scheme) => {
  const variables = variablesOf(scheme);
  const fills = Object.entries({ ...CODE_FILLS, background: "var(--motes-surface)" });

  it.each(
    Object.entries(codeColours(scheme)).flatMap(([hue, colour]) =>
      fills.map(([fill, value]) => [hue, fill, colour, value] as const),
    ),
  )("in %s can be read on the fill of %s", (_hue, _fill, colour, value) => {
    expect(contrast(colour, resolved(variables, value))).toBeGreaterThanOrEqual(TEXT_MIN);
  });
});

describe.each(SCHEMES)("the icons on a block in the %s scheme", (scheme) => {
  /** Every colour a block is filled with, a shadow's included. */
  const fills = [
    ...new Set(
      Object.values(BLOCKS_THEMES[scheme].blockStyles).flatMap((style) => [
        style.colourPrimary,
        style.colourSecondary,
      ]),
    ),
  ];

  it.each(Object.entries(BLOCK_ICONS))("a %s stands out from every block", (_, { fill, mark }) => {
    expect(fills.length).toBeGreaterThan(1);
    expect(fills.filter((block) => contrast(fill, block) < SHAPE_MIN)).toEqual([]);
    expect(contrast(mark, fill)).toBeGreaterThanOrEqual(TEXT_MIN);
  });
});
