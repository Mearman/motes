import {
  ActionIcon,
  CloseButton,
  createTheme,
  localStorageColorSchemeManager,
  rem,
} from "@mantine/core";
import type { CSSVariablesResolver, MantineColorScheme } from "@mantine/core";
import { themeToVars } from "@mantine/vanilla-extract";
import { COLOR_SCHEME_KEY, DEFAULT_COLOR_SCHEME } from "./color-scheme.ts";
import { charcoal, MARK_COLOURS, moss } from "./palette.ts";

/** The shade of the primary colour used for fills in each scheme: white text on it passes AA, and it stands out from the white and the charcoal bodies alike. */
const PRIMARY_SHADE = { dark: 7, light: 7 } as const;
/** The diameter of a slider's thumb, in pixels: the WCAG 2.2 least target size, so a thumb is easy to take by touch and never too close to a neighbouring control. */
const SLIDER_THUMB_PX = 24;
/** The least side of an icon button, in pixels: the WCAG 2.2 least target size (SC 2.5.8), which Mantine's two smallest sizes fall under. */
const TARGET_MIN_PX = 24;
/** The icon button sizes Mantine draws under the least target size. */
const UNDERSIZED = new Set<unknown>(["xs", "sm"]);
/** How long a pointer must rest on a control before its tooltip shows, in milliseconds. */
const TOOLTIP_DELAY_MS = 400;

/** The system interface face, so the app feels native on every platform and loads no font; the block editor sets its blocks in it too. */
export const SANS =
  'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", "Noto Sans", Arial, sans-serif';
/** The face for code, metrics and anything whose digits must line up. */
const MONO =
  '"JetBrains Mono", "SF Mono", ui-monospace, Menlo, Consolas, "Liberation Mono", monospace';

/**
 * The application's theme: every colour, face, radius, spacing and shadow of the interface comes from here, through Mantine's CSS variables.
 */
export const theme = createTheme({
  autoContrast: true,
  colors: { dark: charcoal, moss },
  components: {
    // The two smallest sizes keep their look but take the least target size, so no icon button is too small to hit.
    ActionIcon: ActionIcon.extend({
      defaultProps: { variant: "subtle" },
      vars: (_theme, props) => ({
        group: {},
        groupSection: {},
        root: UNDERSIZED.has(props.size) ? { "--ai-size": rem(TARGET_MIN_PX) } : {},
      }),
    }),
    // A link inside text is told apart by more than its colour, which axe's link-in-text-block rule requires.
    Anchor: { defaultProps: { underline: "always" } },
    CloseButton: CloseButton.extend({
      vars: (_theme, props) => ({
        root: UNDERSIZED.has(props.size) ? { "--cb-size": rem(TARGET_MIN_PX) } : {},
      }),
    }),
    Notification: { defaultProps: { closeButtonProps: { "aria-label": "Dismiss" } } },
    Slider: { defaultProps: { thumbSize: SLIDER_THUMB_PX } },
    Tooltip: { defaultProps: { openDelay: TOOLTIP_DELAY_MS, withArrow: true } },
  },
  cursorType: "pointer",
  defaultRadius: "md",
  fontFamily: SANS,
  fontFamilyMonospace: MONO,
  headings: { fontFamily: SANS, fontWeight: "650" },
  primaryColor: "moss",
  primaryShade: PRIMARY_SHADE,
  radius: { lg: "0.75rem", md: "0.5rem", sm: "0.3125rem", xl: "1rem", xs: "0.1875rem" },
});

/** The theme as CSS variable references, for `*.css.ts` files. */
export const vars = themeToVars(theme);

/** The names of the workbench's own colour variables, which follow the colour scheme. */
const WORKBENCH = {
  /** The activity bar and the status bar: the frame around everything. */
  chrome: "--motes-chrome",
  /** Dividers between panes. */
  divider: "--motes-divider",
  /** The side and bottom panels. */
  panel: "--motes-panel",
  /** The area the simulation is drawn on. */
  stage: "--motes-stage",
  /** Text on the chrome that is quieter than body text but still readable. */
  quiet: "--motes-quiet",
  /** The halo drawn under every agent's mark on the world, so a mark stands apart from any patch colour. */
  markHalo: "--motes-mark-halo",
  /** The outline drawn over every agent's mark. */
  markOutline: "--motes-mark-outline",
} as const;

/** The custom properties a canvas reads when it draws, since a canvas takes colours as values rather than as `var()` references. */
export const CANVAS_PROPERTIES = {
  markHalo: WORKBENCH.markHalo,
  markOutline: WORKBENCH.markOutline,
} as const;

/**
 * The workbench's semantic colours as CSS variable references, for `*.css.ts` files; each resolves per scheme through {@link resolver}.
 */
export const workbench = {
  chrome: `var(${WORKBENCH.chrome})`,
  divider: `var(${WORKBENCH.divider})`,
  markHalo: `var(${WORKBENCH.markHalo})`,
  markOutline: `var(${WORKBENCH.markOutline})`,
  panel: `var(${WORKBENCH.panel})`,
  quiet: `var(${WORKBENCH.quiet})`,
  stage: `var(${WORKBENCH.stage})`,
} as const;

/**
 * Sets the workbench's semantic colours for each scheme and darkens Mantine's light dimmed text, which is below AA contrast on white.
 * @returns The variables, shared and per scheme.
 */
export const resolver: CSSVariablesResolver = () => ({
  dark: {
    [WORKBENCH.chrome]: "var(--mantine-color-dark-9)",
    [WORKBENCH.divider]: "var(--mantine-color-dark-5)",
    [WORKBENCH.markHalo]: MARK_COLOURS.dark.halo,
    [WORKBENCH.markOutline]: MARK_COLOURS.dark.outline,
    [WORKBENCH.panel]: "var(--mantine-color-dark-8)",
    [WORKBENCH.quiet]: "var(--mantine-color-dark-1)",
    [WORKBENCH.stage]: "var(--mantine-color-dark-9)",
  },
  light: {
    "--mantine-color-dimmed": "var(--mantine-color-gray-7)",
    [WORKBENCH.chrome]: "var(--mantine-color-gray-1)",
    [WORKBENCH.divider]: "var(--mantine-color-gray-3)",
    [WORKBENCH.markHalo]: MARK_COLOURS.light.halo,
    [WORKBENCH.markOutline]: MARK_COLOURS.light.outline,
    [WORKBENCH.panel]: "var(--mantine-color-gray-0)",
    [WORKBENCH.quiet]: "var(--mantine-color-gray-7)",
    [WORKBENCH.stage]: "var(--mantine-color-gray-1)",
  },
  variables: {},
});

/** Keeps the chosen scheme in local storage under the key the pre-paint script reads. */
export const colorSchemeManager = localStorageColorSchemeManager({ key: COLOR_SCHEME_KEY });

/** The scheme a first visit opens in. */
export const defaultColorScheme: MantineColorScheme = DEFAULT_COLOR_SCHEME;
