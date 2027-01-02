import { rem } from "@mantine/core";
import { globalStyle, style } from "@vanilla-extract/css";
import { vars, workbench } from "../theme/theme.ts";

/** The widest a document page grows, in pixels, before it centres. */
const PAGE_MAX_PX = 1280;
/** The least width of a gallery card, in pixels. */
const CARD_MIN_PX = 232;
/** The diameter of a category's dot, in pixels. */
const DOT_PX = 10;

/** A page of the workbench that reads as a document: centred, with a comfortable measure. */
export const documentPage = style({
  marginInline: "auto",
  maxWidth: rem(PAGE_MAX_PX),
  padding: `${vars.spacing.lg} ${vars.spacing.md} ${vars.spacing.xl}`,
  width: "100%",
});

/** The grid of a gallery's cards: as many columns as fit a card's least width. */
export const cardGrid = style({
  display: "grid",
  gap: vars.spacing.md,
  gridTemplateColumns: `repeat(auto-fill, minmax(min(100%, ${rem(CARD_MIN_PX)}), 1fr))`,
  listStyle: "none",
  margin: 0,
  padding: 0,
});

/** The grid of a few cards that share a row: the cards take the row's whole width, where the gallery's grid would keep its empty columns. */
export const rowGrid = style([
  cardGrid,
  { gridTemplateColumns: `repeat(auto-fit, minmax(min(100%, ${rem(CARD_MIN_PX)}), 1fr))` },
]);

/** A model card of the gallery: lifts and takes the primary colour on its edge when pointed at or focused. */
export const card = style({
  backgroundColor: workbench.surface,
  color: "inherit",
  display: "flex",
  flexDirection: "column",
  height: "100%",
  textDecoration: "none",
  transition: "border-color 150ms ease-out, transform 150ms ease-out, box-shadow 150ms ease-out",
  selectors: {
    "&:hover, &:focus-visible": {
      borderColor: vars.colors.primaryColors.filled,
      boxShadow: vars.shadows.md,
      transform: `translateY(calc(-1 * ${rem(2)}))`,
    },
  },
  "@media": {
    "(prefers-reduced-motion: reduce)": {
      transition: "none",
      selectors: { "&:hover, &:focus-visible": { transform: "none" } },
    },
  },
});

/** The strip a card's thumbnail fills, edge to edge, with a crisp bottom seam so every picture separates cleanly from its card body. */
export const thumbnailFrame = style({
  aspectRatio: "16 / 10",
  backgroundColor: workbench.stage,
  borderBottom: `${rem(1)} solid ${workbench.divider}`,
  overflow: "hidden",
  // The section bleeds past the card's padding on both sides, so its width is stated rather than left to the cross-axis stretch: WebKit works the aspect ratio's height out from the width before the stretch and the negative margins, which left the frame about a fifth too short.
  width: `calc(100% + 2 * var(--card-padding))`,
  // Mantine's card section sets its own display, which a plain rule of this size loses to.
  selectors: { "&&": { display: "flex" } },
});

/** A picture drawn a cell to a pixel, scaled up without smoothing so cells stay crisp, and cropped to the strip's shape from its centre so no band of the card shows beside or above it: the world's middle is what a model is known by, and its edges say little. */
export const thumbnail = style({
  height: "100%",
  imageRendering: "pixelated",
  objectFit: "cover",
  transition: "transform 180ms ease-out",
  width: "100%",
  selectors: {
    [`${card}:hover &, ${card}:focus-visible &`]: {
      transform: "scale(1.03)",
    },
  },
  "@media": {
    "(prefers-reduced-motion: reduce)": {
      transition: "none",
      selectors: { [`${card}:hover &, ${card}:focus-visible &`]: { transform: "none" } },
    },
  },
});

/** Restrained footer inside a gallery card showing model metadata and a subtle hover arrow. */
export const cardFooter = style({
  alignItems: "center",
  borderTop: `${rem(1)} solid ${workbench.borderSubtle}`,
  color: workbench.quiet,
  display: "flex",
  fontSize: vars.fontSizes.xs,
  gap: vars.spacing.xs,
  justifyContent: "space-between",
  marginTop: "auto",
  paddingTop: vars.spacing.xs,
});

/** What a card says of its model: its parameters and badges, each whole, on another line where the card is too narrow for them all. */
export const cardFacts = style({
  alignItems: "center",
  display: "flex",
  flexWrap: "wrap",
  gap: `calc(${vars.spacing.xs} / 2)`,
});

globalStyle(`${cardFacts} > *`, { flexShrink: 0, whiteSpace: "nowrap" });

export const cardArrow = style({
  flexShrink: 0,
  opacity: 0.45,
  transition: "transform 150ms ease-out, opacity 150ms ease-out",
  selectors: {
    [`${card}:hover &, ${card}:focus-visible &`]: {
      opacity: 1,
      transform: `translateX(${rem(2)})`,
    },
  },
  "@media": {
    "(prefers-reduced-motion: reduce)": {
      transition: "none",
      selectors: { [`${card}:hover &, ${card}:focus-visible &`]: { transform: "none" } },
    },
  },
});

const SEARCH_MIN_PX = 220;
const SEARCH_MAX_PX = 340;

/** Search input on the gallery page, sized to share a row with category filter chips. */
export const gallerySearch = style({
  flex: `1 1 ${rem(SEARCH_MIN_PX)}`,
  maxWidth: rem(SEARCH_MAX_PX),
});

/** The coloured dot before a category's heading, as Scratch colours its block categories. */
export const categoryDot = style({
  borderRadius: "50%",
  display: "inline-block",
  flex: "none",
  height: rem(DOT_PX),
  width: rem(DOT_PX),
});

/** A pane of the model page: a column that fills its share of the area and scrolls inside itself only when its content overflows. */
export const pane = style({
  display: "flex",
  flexDirection: "column",
  minHeight: 0,
  minWidth: 0,
  overflow: "auto",
  selectors: { "&[hidden]": { display: "none" } },
});

/** The model page: the pane switch above the panes, filling the main area. */
export const page = style({
  display: "flex",
  flex: 1,
  flexDirection: "column",
  minHeight: 0,
  overflow: "hidden",
});

/** Where the model's name and run controls are drawn, above the switch between the panes and whatever they show: it takes their height and nothing while they are not drawn. */
export const runHost = style({
  display: "flex",
  flex: "none",
  flexDirection: "column",
  gap: vars.spacing.xs,
  padding: `${vars.spacing.sm} ${vars.spacing.sm} 0`,
  selectors: { "&:empty": { display: "none" } },
});

/** The switch between the model page's panes, on a narrow screen or with the source docked as a tab. */
export const paneSwitch = style({
  alignSelf: "flex-start",
  margin: `${vars.spacing.xs} ${vars.spacing.sm} 0`,
});

/** The model page's panes side by side, filling the main area. */
export const panes = style({
  display: "flex",
  flex: 1,
  minHeight: 0,
});

/** The world's pane, which takes what the source leaves; the stage inside fits itself to it. */
export const stagePane = style([pane, { flex: 1, overflow: "hidden" }]);

/** The right dock, sized by its separator; its tabs scroll inside themselves. */
export const rightDock = style([pane, { flex: "none", overflow: "hidden" }]);

/** A pane shown alone, filling the area. */
export const fullPane = style([pane, { flex: 1 }]);

/** The centred state of a page that is loading or cannot be shown. */
export const centred = style({
  alignItems: "center",
  display: "flex",
  flex: 1,
  justifyContent: "center",
  padding: vars.spacing.xl,
});

/** The space above and below the words of a button that wraps them, in pixels. */
const WRAPPED_PADDING_PX = 4;

/** A button whose words name what it opens, a model's title among them: they wrap where the window is narrower than they are, since a button otherwise keeps them on one line and cuts them off. Wrapped words fill the button's fixed height, so the padding keeps them off its edges. */
export const wrappingButton = style({
  // The doubled class outranks the fixed height and the one line Mantine gives a button.
  selectors: {
    "&&": {
      height: "auto",
      maxWidth: "100%",
      minHeight: "var(--button-height)",
      paddingBlock: rem(WRAPPED_PADDING_PX),
    },
  },
});

export const wrappingLabel = style({
  selectors: { "&&": { overflowWrap: "anywhere", whiteSpace: "normal" } },
});

/** What a program said of its failure, its lines kept and a long one broken, so a trace never widens the page. */
export const failureText = style({ overflowWrap: "anywhere", whiteSpace: "pre-wrap" });

/** The least height of a skeleton's filling part, in pixels. */
const SKELETON_FILL_MIN_PX = 120;

/** A skeleton that fills its page, as the page it stands for will, and is clipped to it: a skeleton has nothing to take the focus, so the page's scroll area, which nothing in a skeleton can make scroll by the keyboard, must have nothing to scroll (WCAG 2.2 SC 2.1.1, axe's `scrollable-region-focusable`). */
export const skeletonPage = style({ flex: 1, minHeight: 0, overflow: "hidden" });

/** The skeleton of a document page: the page's own column, filling the height of the page and no more. */
export const skeletonDocument = style([documentPage, skeletonPage]);

/** The part of a skeleton that takes the space left, as the world or the workspace will. */
export const skeletonFill = style({ flex: 1, minHeight: rem(SKELETON_FILL_MIN_PX) });

/** A narrow screen's panes: the world above the model's tabs, or the source alone. The world, its readouts and the tabs are one column that scrolls as a whole, so nothing of the world is cut off by the tabs under it. */
export const narrowPanes = style({
  display: "flex",
  flex: 1,
  flexDirection: "column",
  minHeight: 0,
  overflowY: "auto",
});

/** The least height, in pixels, of the model's tabs on a narrow screen: the tab row. */
const NARROW_TABS_MIN_PX = 36;
/** The least share of a narrow screen's height, in hundredths, that the model's tabs keep: room for the first parameters once the column is scrolled to them. */
const NARROW_TABS_MIN_DVH = 30;

/** The world on a narrow screen, above the model's tabs, at its whole height: the column it is in scrolls. */
export const narrowStage = style([pane, { flex: "none", overflow: "visible" }]);

/** The model's tabs under the world on a narrow screen, at their content's height and no less than their least. */
export const narrowTabs = style({
  borderTop: `${rem(1)} solid ${workbench.divider}`,
  flex: "1 0 auto",
  minHeight: `max(${rem(NARROW_TABS_MIN_PX)}, ${String(NARROW_TABS_MIN_DVH)}dvh)`,
  // The doubled class outranks the block display Mantine gives the root, which sizes the panels as a column the tab list sits above.
  selectors: {
    "&&": { display: "flex", flexDirection: "column" },
    "&&[hidden]": { display: "none" },
  },
});

/** The model's tab list on a narrow screen: one row that scrolls sideways rather than wrapping, so no tab sits alone on a second row. */
export const narrowTabList = style({
  // The doubled class outranks the wrapping Mantine gives the list.
  selectors: { "&&": { flexWrap: "nowrap", overflowX: "auto", scrollbarWidth: "none" } },
});

/** A tab of the model on a narrow screen: its label plus an equal share of the row's free space, with no fixed padding, so the five fit a phone's row whatever the font's metrics and overflow only if the labels alone are wider than the row. */
export const narrowTab = style({
  // The doubled class outranks the padding Mantine gives a tab.
  selectors: { "&&": { flex: "1 1 auto", paddingInline: 0 } },
});

/** A field that holds code, in the code views' face. */
export const codeField = style({
  // The doubled class outranks the face Mantine gives a field.
  selectors: { "&&": { fontFamily: vars.fontFamilyMonospace } },
});
