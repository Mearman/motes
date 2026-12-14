import { DEFAULT_THEME } from "@mantine/core";
import type { MantineColorsTuple } from "@mantine/core";
import * as Blockly from "blockly/core";
import { charcoal, moss, PURE_WHITE } from "./palette.ts";
import { hatStyle, HUES, hueStyle } from "./hue-style.ts";
import { SANS } from "./theme.ts";

/** A colour scheme the block editor is drawn in. */
export type BlocksScheme = "dark" | "light";

/** The largest brightness Blockly's HSV conversion takes. */
const BRIGHTNESS_MAX = 255;
/** The size the blocks' text is set in, in points. */
const BLOCK_FONT_SIZE = 11;
const BLOCK_FONT_WEIGHT = "600";

/** A colour as HSV saturation and brightness, each from 0 to 1, which a hue completes. */
interface Tone {
  readonly saturation: number;
  readonly brightness: number;
}

/**
 * How a block's colours are made from its hue in each scheme: the primary fill and the secondary fill (a shadow block, a little lighter and paler) are each dark enough for the blocks' white text to keep AA contrast on every hue, the yellows being the limit, and the tertiary (the outline) darker. The dark scheme's fills are less saturated so they do not glare on its charcoal workspace.
 */
const BLOCK_TONES: Readonly<
  Record<BlocksScheme, Readonly<Record<"primary" | "secondary" | "tertiary", Tone>>>
> = {
  dark: {
    primary: { brightness: 0.44, saturation: 0.5 },
    secondary: { brightness: 0.47, saturation: 0.35 },
    tertiary: { brightness: 0.32, saturation: 0.55 },
  },
  light: {
    primary: { brightness: 0.44, saturation: 0.6 },
    secondary: { brightness: 0.47, saturation: 0.4 },
    tertiary: { brightness: 0.36, saturation: 0.65 },
  },
};

/** The opacities of the theme's translucent parts. */
const OPACITY = { flyout: 1, glow: 0.6, insertion: 0.3, scrollbar: 0.8 } as const;

/** A shade of one of the theme's colour scales, or a literal colour constant from the palette. */
type Swatch =
  { readonly scale: MantineColorsTuple; readonly shade: number } | { readonly literal: string };

/** The parts of the editor around the blocks and the shade each takes in each scheme: the workspace in the scheme's surface colour, the toolbox and flyout in its panel colours, and the cursor, marker and selection in the primary colour. */
const COMPONENT_SWATCHES: Readonly<
  Record<
    BlocksScheme,
    Readonly<
      Record<
        | "cursor"
        | "flyout"
        | "flyoutText"
        | "insertion"
        | "marker"
        | "scrollbar"
        | "selected"
        | "toolbox"
        | "toolboxText"
        | "workspace",
        Swatch
      >
    >
  >
> = {
  dark: {
    cursor: { scale: moss, shade: 4 },
    flyout: { scale: charcoal, shade: 6 },
    flyoutText: { scale: charcoal, shade: 0 },
    insertion: { scale: charcoal, shade: 0 },
    marker: { scale: moss, shade: 3 },
    scrollbar: { scale: charcoal, shade: 2 },
    selected: { scale: moss, shade: 4 },
    toolbox: { scale: charcoal, shade: 8 },
    toolboxText: { scale: charcoal, shade: 0 },
    workspace: { scale: charcoal, shade: 7 },
  },
  light: {
    cursor: { scale: moss, shade: 7 },
    flyout: { scale: DEFAULT_THEME.colors.gray, shade: 0 },
    flyoutText: { scale: DEFAULT_THEME.colors.gray, shade: 9 },
    insertion: { scale: DEFAULT_THEME.colors.gray, shade: 9 },
    marker: { scale: moss, shade: 8 },
    scrollbar: { scale: DEFAULT_THEME.colors.gray, shade: 7 },
    selected: { scale: moss, shade: 5 },
    toolbox: { scale: DEFAULT_THEME.colors.gray, shade: 1 },
    toolboxText: { scale: DEFAULT_THEME.colors.gray, shade: 9 },
    workspace: { literal: PURE_WHITE },
  },
};

/**
 * A shade of a colour scale.
 * @param scale - The scale.
 * @param shade - The shade, 0 the lightest.
 * @returns The colour.
 * @throws RangeError when the scale has no such shade, which a Mantine scale of ten always has.
 */
function shadeOf(scale: MantineColorsTuple, shade: number): string {
  const colour = scale[shade];
  if (colour === undefined) {
    throw new RangeError(`the colour scale has no shade ${String(shade)}`);
  }

  return colour;
}

/**
 * A colour of a hue at an HSV saturation and brightness.
 * @param hue - The hue in degrees.
 * @param tone - The saturation and brightness.
 * @returns The colour as hex.
 */
function toneOf(hue: number, tone: Tone): string {
  return Blockly.utils.colour.hsvToHex(hue, tone.saturation, tone.brightness * BRIGHTNESS_MAX);
}

/**
 * The parts of the editor around the blocks in a scheme, from {@link COMPONENT_SWATCHES}.
 * @param scheme - The colour scheme.
 * @returns The component styles.
 */
function componentsOf(scheme: BlocksScheme): Blockly.Theme.ComponentStyle {
  const swatches = COMPONENT_SWATCHES[scheme];
  const colour = (swatch: Swatch): string =>
    "literal" in swatch ? swatch.literal : shadeOf(swatch.scale, swatch.shade);

  return {
    cursorColour: colour(swatches.cursor),
    flyoutBackgroundColour: colour(swatches.flyout),
    flyoutForegroundColour: colour(swatches.flyoutText),
    flyoutOpacity: OPACITY.flyout,
    insertionMarkerColour: colour(swatches.insertion),
    insertionMarkerOpacity: OPACITY.insertion,
    markerColour: colour(swatches.marker),
    scrollbarColour: colour(swatches.scrollbar),
    scrollbarOpacity: OPACITY.scrollbar,
    selectedGlowColour: colour(swatches.selected),
    selectedGlowOpacity: OPACITY.glow,
    toolboxBackgroundColour: colour(swatches.toolbox),
    toolboxForegroundColour: colour(swatches.toolboxText),
    workspaceBackgroundColour: colour(swatches.workspace),
  };
}

/**
 * The block editor's theme in a colour scheme: its workspace, toolbox, flyout, scrollbars, cursor and glows from the theme's colour scales, the interface face, and a block style and category style for every hue, toned so the blocks' text stays legible in the scheme. Blocks name their style by {@link hueStyle}, so switching the workspace's theme recolours every block in place, keeping the blocks, their selection and the undo history.
 * @param scheme - The colour scheme.
 * @returns The theme.
 */
function themeOf(scheme: BlocksScheme): Blockly.Theme {
  const tones = BLOCK_TONES[scheme];
  const blockStyles: Record<string, Partial<Blockly.Theme.BlockStyle>> = {};
  const categoryStyles: Record<string, Blockly.Theme.CategoryStyle> = {};
  for (let hue = 0; hue < HUES; hue += 1) {
    const primary = toneOf(hue, tones.primary);
    const style = {
      colourPrimary: primary,
      colourSecondary: toneOf(hue, tones.secondary),
      colourTertiary: toneOf(hue, tones.tertiary),
    };
    blockStyles[hueStyle(hue)] = style;
    // A hat takes its cap from its style, which a change of theme applies again, so the cap is part of the style rather than set on the block.
    blockStyles[hatStyle(hue)] = { ...style, hat: "cap" };
    categoryStyles[hueStyle(hue)] = { colour: primary };
  }
  const motes = new Blockly.Theme(
    `motes-${scheme}`,
    blockStyles,
    categoryStyles,
    componentsOf(scheme),
  );
  motes.setFontStyle({
    family: SANS,
    size: BLOCK_FONT_SIZE,
    weight: BLOCK_FONT_WEIGHT,
  });

  return motes;
}

/** The block editor's theme in each scheme, made once. */
export const BLOCKS_THEMES: Readonly<Record<BlocksScheme, Blockly.Theme>> = {
  dark: themeOf("dark"),
  light: themeOf("light"),
};
