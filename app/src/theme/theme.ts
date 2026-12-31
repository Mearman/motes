import {
  ActionIcon,
  createTheme,
  darken,
  localStorageColorSchemeManager,
  Portal,
  rem,
} from "@mantine/core";
import type { CSSVariablesResolver, MantineColorScheme, MantineTheme } from "@mantine/core";
import type { MouseEvent } from "react";
import { themeToVars } from "@mantine/vanilla-extract";
import { COLOR_SCHEME_KEY, DEFAULT_COLOR_SCHEME } from "./color-scheme.ts";
import { closeTarget, selectedSegment } from "./controls.css.ts";
import { menuItem, option, paletteAction, sliderLabel, tooltip } from "./floating.css.ts";
import {
  forcedBar,
  forcedIndicator,
  forcedPressed,
  forcedTab,
  forcedThumb,
  forcedTrack,
} from "./forced-colors.css.ts";
import {
  ACCENT_TINT,
  charcoal,
  DARK_CODE_MARK,
  MARK_COLOURS,
  moss,
  PURE_WHITE,
  WARNING_TEXT,
} from "./palette.ts";
import { TARGET_MIN_PX } from "../workbench/sizes.ts";
import { touchHeight, touchRow, touchSlider } from "./touch-targets.css.ts";

/** The shade of the primary colour used for fills in each scheme: white text on it passes AA, and it stands out from the white and the charcoal bodies alike. */
const PRIMARY_SHADE = { dark: 7, light: 7 } as const;
/** The diameter of a slider's thumb, in pixels: the WCAG 2.2 least target size, so a thumb is easy to take by touch and never too close to a neighbouring control. */
export const SLIDER_THUMB_PX = 24;
/** The height a select's list of options scrolls beyond, in pixels: Mantine's own. */
const OPTIONS_MAX_PX = 220;
/** The icon button sizes Mantine draws under the least target size. */
const UNDERSIZED = new Set<unknown>(["xs", "sm"]);
/** How long a pointer must rest on a control before its tooltip shows, in milliseconds. */
const TOOLTIP_DELAY_MS = 400;

/** The id of the element of `index.html` that everything drawn over the page is drawn into. */
export const OVERLAYS_ID = "overlays";

/** The system interface face, so the app feels native on every platform and loads no font; the block editor sets its blocks in it too. */
export const SANS =
  'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", "Noto Sans", Arial, sans-serif';
/** The scale of headings in the interface, in pixels. */
const HEADING_PX = { h1: 28, h2: 22, h3: 18, h4: 16, h5: 14, h6: 13 } as const;

/** The face for code, metrics and anything whose digits must line up. */
const MONO =
  '"JetBrains Mono", "SF Mono", ui-monospace, Menlo, Consolas, "Liberation Mono", monospace';

/**
 * Gives the control the pointer has entered the keyboard's focus.
 * @param event - The pointer's entering it.
 */
function takeFocus(event: Readonly<MouseEvent<HTMLElement>>): void {
  event.currentTarget.focus({ preventScroll: true });
}

/**
 * The application's theme: every colour, face, radius, spacing and shadow of the interface comes from here, through Mantine's CSS variables.
 */
export const theme = createTheme({
  autoContrast: true,
  colors: { dark: charcoal, moss },
  components: {
    // The two smallest sizes keep their look but take the least target size, so no icon button is too small to hit.
    ActionIcon: ActionIcon.extend({
      classNames: { root: `${forcedPressed} ${touchHeight}` },
      defaultProps: { variant: "subtle" },
      vars: (_theme, props) => ({
        group: {},
        groupSection: {},
        root: UNDERSIZED.has(props.size) ? { "--ai-size": rem(TARGET_MIN_PX) } : {},
      }),
    }),
    // A link inside text is told apart by more than its colour, which axe's link-in-text-block rule requires.
    Anchor: { defaultProps: { underline: "always" } },
    Button: { classNames: { root: `${forcedPressed} ${touchHeight}` } },
    CloseButton: { classNames: { root: closeTarget } },
    Drawer: { defaultProps: { closeButtonProps: { "aria-label": "Close" } } },
    // Mantine draws a dialog's header as a `header` element. Its `section` has the role of a dialog, so it does not scope the header, which is then a banner landmark: a second one beside the workbench's.
    DrawerHeader: { defaultProps: { component: "div" } },
    Modal: { defaultProps: { closeButtonProps: { "aria-label": "Close" } } },
    ModalHeader: { defaultProps: { component: "div" } },
    Notification: { defaultProps: { closeButtonProps: { "aria-label": "Dismiss" } } },
    Input: { classNames: { input: touchHeight } },
    // Mantine puts an empty element that takes the keyboard's focus in an open menu, before its items. It has no role, and a menu may hold only its items, so the first item takes the focus instead.
    Menu: {
      classNames: { item: menuItem },
      defaultProps: { withInitialFocusPlaceholder: false },
    },
    MenuItem: { defaultProps: { onMouseEnter: takeFocus } },
    NavLink: { classNames: { root: touchHeight } },
    SegmentedControl: {
      classNames: { indicator: `${forcedIndicator} ${selectedSegment}`, label: touchRow },
    },
    // Mantine scrolls a long list inside an area that takes the keyboard's focus and stands between the list and its options, which a listbox may hold nothing but; the list scrolls on its own instead, at the height Mantine gives that area.
    Select: {
      classNames: { option },
      defaultProps: { withScrollArea: false },
      styles: { options: { maxHeight: rem(OPTIONS_MAX_PX), overflowY: "auto" } },
    },
    // Mantine draws what opens over the page at the end of the body, outside every landmark.
    Portal: Portal.extend({ defaultProps: { target: `#${OVERLAYS_ID}` } }),
    Slider: {
      classNames: {
        bar: forcedBar,
        label: sliderLabel,
        thumb: forcedThumb,
        track: forcedTrack,
        trackContainer: touchSlider,
      },
      defaultProps: { thumbSize: SLIDER_THUMB_PX },
    },
    Spotlight: { classNames: { action: paletteAction } },
    Tabs: { classNames: { tab: `${forcedTab} ${touchHeight}` } },
    Tooltip: {
      classNames: { tooltip },
      defaultProps: { multiline: true, openDelay: TOOLTIP_DELAY_MS, withArrow: true },
    },
  },
  cursorType: "pointer",
  defaultRadius: "md",
  fontFamily: SANS,
  fontFamilyMonospace: MONO,
  headings: {
    fontFamily: SANS,
    fontWeight: "650",
    sizes: {
      h1: { fontSize: rem(HEADING_PX.h1), lineHeight: "1.2" },
      h2: { fontSize: rem(HEADING_PX.h2), lineHeight: "1.25" },
      h3: { fontSize: rem(HEADING_PX.h3), lineHeight: "1.3" },
      h4: { fontSize: rem(HEADING_PX.h4), lineHeight: "1.35" },
      h5: { fontSize: rem(HEADING_PX.h5), lineHeight: "1.4" },
      h6: { fontSize: rem(HEADING_PX.h6), lineHeight: "1.4" },
    },
  },
  primaryColor: "moss",
  primaryShade: PRIMARY_SHADE,
  radius: { lg: "0.75rem", md: "0.5rem", sm: "0.3125rem", xl: "1rem", xs: "0.1875rem" },
});

/** The theme as CSS variable references, for `*.css.ts` files. */
export const vars = themeToVars(theme);

/** The names of the workbench's own colour variables, which follow the colour scheme. */
const WORKBENCH = {
  /** Subtle primary wash for highlighted cards, active tags, and Pareto-front rows. */
  accentTint: "--motes-accent-tint",
  /** Softer inner hairline inside cards and control strips. */
  borderSubtle: "--motes-border-subtle",
  /** The activity bar and the status bar: the frame around everything. */
  chrome: "--motes-chrome",
  /** The fill behind a passage of code a search found or a problem is about. */
  codeMark: "--motes-code-mark",
  /** Semantic danger colour for errors and failed states. */
  danger: "--motes-danger",
  /** Dividers between panes. */
  divider: "--motes-divider",
  /** The edge of a small mark whose fill may match what it is drawn on, such as a legend swatch: it meets the non-text contrast (3:1) against every panel and card. */
  markEdge: "--motes-mark-edge",
  /** The halo drawn under every agent's mark on the world, so a mark stands apart from any patch colour. */
  markHalo: "--motes-mark-halo",
  /** The outline drawn over every agent's mark. */
  markOutline: "--motes-mark-outline",
  /** The side and bottom panels. */
  panel: "--motes-panel",
  /** Text on the chrome that is quieter than body text but still readable. */
  quiet: "--motes-quiet",
  /** Thin scrollbar thumb matching the current scheme. */
  scrollbarThumb: "--motes-scrollbar-thumb",
  /** The outline of the selected block of the block editor. */
  selection: "--motes-selection",
  /** The area the simulation is drawn on. */
  stage: "--motes-stage",
  /** Elevated card and editor body surface. */
  surface: "--motes-surface",
  /** Recessed interior surface for readouts, pills, and dropzones. */
  surfaceSubtle: "--motes-surface-subtle",
  /** The line round the selected item of a segmented switch or toggle row, which meets the non-text contrast (3:1) against the track and the item's own fill. */
  switchEdge: "--motes-switch-edge",
  /** The raised fill of the selected item of a segmented switch or toggle row. */
  switchRaised: "--motes-switch-raised",
  /** The word of an unselected item. */
  switchText: "--motes-switch-text",
  /** The word of the selected item. */
  switchTextOn: "--motes-switch-text-on",
  /** The track a segmented switch or toggle row sits on. */
  switchTrack: "--motes-switch-track",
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
  accentTint: `var(${WORKBENCH.accentTint})`,
  borderSubtle: `var(${WORKBENCH.borderSubtle})`,
  chrome: `var(${WORKBENCH.chrome})`,
  codeMark: `var(${WORKBENCH.codeMark})`,
  danger: `var(${WORKBENCH.danger})`,
  divider: `var(${WORKBENCH.divider})`,
  markEdge: `var(${WORKBENCH.markEdge})`,
  markHalo: `var(${WORKBENCH.markHalo})`,
  markOutline: `var(${WORKBENCH.markOutline})`,
  panel: `var(${WORKBENCH.panel})`,
  quiet: `var(${WORKBENCH.quiet})`,
  scrollbarThumb: `var(${WORKBENCH.scrollbarThumb})`,
  selection: `var(${WORKBENCH.selection})`,
  stage: `var(${WORKBENCH.stage})`,
  surface: `var(${WORKBENCH.surface})`,
  surfaceSubtle: `var(${WORKBENCH.surfaceSubtle})`,
  switchEdge: `var(${WORKBENCH.switchEdge})`,
  switchRaised: `var(${WORKBENCH.switchRaised})`,
  switchText: `var(${WORKBENCH.switchText})`,
  switchTextOn: `var(${WORKBENCH.switchTextOn})`,
  switchTrack: `var(${WORKBENCH.switchTrack})`,
} as const;

/** Mantine's darkest red, the one white words and, in the light scheme, red text both meet AA contrast with. */
const DARKEST_RED = 9;
/** How much a filled red button darkens under the pointer, as a share of its colour. */
const RED_HOVER_DARKEN = 0.1;
/** How much darker than that red the words on a light tint of it are, as a share of the colour: the least step at which they meet AA contrast on the deeper tint under the pointer too. */
const RED_WORDS_DARKEN = 0.15;

/**
 * The fills of a red button, which Mantine sets in each scheme's own variables.
 * @param whole - The theme, whose red the hover's is darkened from.
 * @returns The variables.
 */
function redFills(whole: MantineTheme): Readonly<Record<string, string>> {
  return {
    "--mantine-color-red-filled": `var(--mantine-color-red-${String(DARKEST_RED)})`,
    "--mantine-color-red-filled-hover": darken(whole.colors.red[DARKEST_RED], RED_HOVER_DARKEN),
  };
}

/**
 * Sets the workbench's semantic colours for each scheme, darkens Mantine's light dimmed text and the text of its light yellow notices and red buttons, which are below AA contrast on white and on their tints, and the hints in its empty fields, which are in both schemes, and gives its error text the workbench's danger colour and its filled red buttons a red white words are read on, since both are below AA contrast as Mantine sets them.
 * @param whole - The theme.
 * @returns The variables, shared and per scheme.
 */
export const resolver: CSSVariablesResolver = (whole) => ({
  dark: {
    "--mantine-color-error": `var(${WORKBENCH.danger})`,
    "--mantine-color-placeholder": `var(${WORKBENCH.quiet})`,
    ...redFills(whole),
    [WORKBENCH.accentTint]: ACCENT_TINT.dark,
    [WORKBENCH.borderSubtle]: "var(--mantine-color-dark-6)",
    [WORKBENCH.chrome]: "var(--mantine-color-dark-9)",
    [WORKBENCH.codeMark]: DARK_CODE_MARK,
    [WORKBENCH.danger]: "var(--mantine-color-red-5)",
    [WORKBENCH.divider]: "var(--mantine-color-dark-5)",
    [WORKBENCH.markEdge]: "var(--mantine-color-dark-3)",
    [WORKBENCH.markHalo]: MARK_COLOURS.dark.halo,
    [WORKBENCH.markOutline]: MARK_COLOURS.dark.outline,
    [WORKBENCH.panel]: "var(--mantine-color-dark-8)",
    [WORKBENCH.quiet]: "var(--mantine-color-dark-1)",
    [WORKBENCH.scrollbarThumb]: "var(--mantine-color-dark-3)",
    [WORKBENCH.selection]: "var(--mantine-color-moss-4)",
    [WORKBENCH.stage]: "var(--mantine-color-dark-9)",
    [WORKBENCH.surface]: "var(--mantine-color-dark-7)",
    [WORKBENCH.surfaceSubtle]: "var(--mantine-color-dark-6)",
    [WORKBENCH.switchEdge]: "var(--mantine-color-moss-4)",
    [WORKBENCH.switchRaised]: "var(--mantine-color-dark-5)",
    [WORKBENCH.switchText]: "var(--mantine-color-dark-1)",
    [WORKBENCH.switchTextOn]: "var(--mantine-color-white)",
    [WORKBENCH.switchTrack]: "var(--mantine-color-dark-8)",
  },
  light: {
    "--mantine-color-dimmed": "var(--mantine-color-gray-7)",
    "--mantine-color-error": `var(${WORKBENCH.danger})`,
    "--mantine-color-placeholder": `var(${WORKBENCH.quiet})`,
    "--mantine-color-red-light-color": darken(whole.colors.red[DARKEST_RED], RED_WORDS_DARKEN),
    "--mantine-color-yellow-light-color": WARNING_TEXT,
    ...redFills(whole),
    [WORKBENCH.accentTint]: ACCENT_TINT.light,
    [WORKBENCH.borderSubtle]: "var(--mantine-color-gray-2)",
    [WORKBENCH.chrome]: "var(--mantine-color-gray-1)",
    [WORKBENCH.codeMark]: "var(--mantine-color-yellow-1)",
    [WORKBENCH.danger]: "var(--mantine-color-red-9)",
    [WORKBENCH.divider]: "var(--mantine-color-gray-3)",
    [WORKBENCH.markEdge]: "var(--mantine-color-gray-6)",
    [WORKBENCH.markHalo]: MARK_COLOURS.light.halo,
    [WORKBENCH.markOutline]: MARK_COLOURS.light.outline,
    [WORKBENCH.panel]: "var(--mantine-color-gray-0)",
    [WORKBENCH.quiet]: "var(--mantine-color-gray-7)",
    [WORKBENCH.scrollbarThumb]: "var(--mantine-color-gray-7)",
    [WORKBENCH.selection]: "var(--mantine-color-moss-7)",
    [WORKBENCH.stage]: "var(--mantine-color-gray-2)",
    [WORKBENCH.surface]: PURE_WHITE,
    [WORKBENCH.surfaceSubtle]: "var(--mantine-color-gray-1)",
    [WORKBENCH.switchEdge]: "var(--mantine-color-moss-7)",
    [WORKBENCH.switchRaised]: "var(--mantine-color-white)",
    [WORKBENCH.switchText]: "var(--mantine-color-gray-7)",
    [WORKBENCH.switchTextOn]: "var(--mantine-color-black)",
    [WORKBENCH.switchTrack]: "var(--mantine-color-gray-1)",
  },
  variables: {},
});

/** Keeps the chosen scheme in local storage under the key the pre-paint script reads. */
export const colorSchemeManager = localStorageColorSchemeManager({ key: COLOR_SCHEME_KEY });

/** The scheme a first visit opens in. */
export const defaultColorScheme: MantineColorScheme = DEFAULT_COLOR_SCHEME;
