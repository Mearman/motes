import { rem } from "@mantine/core";
import { style } from "@vanilla-extract/css";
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

/** The strip a card's thumbnail sits on, in the stage's colour with a crisp bottom seam so every picture separates cleanly from its card body. */
export const thumbnailFrame = style({
  aspectRatio: "16 / 10",
  backgroundColor: workbench.stage,
  borderBottom: `${rem(1)} solid ${workbench.divider}`,
  // The picture is sized against the strip's own box (its inline width), so it keeps its shape and the outline below hugs it.
  containerType: "size",
  overflow: "hidden",
  // Mantine's card section sets its own display, which a plain rule of this size loses to.
  selectors: { "&&": { alignItems: "center", display: "flex", justifyContent: "center" } },
});

/** A picture drawn a cell to a pixel, scaled up without smoothing so cells stay crisp, and edged in the quiet text colour so that whatever its palette (a pale one on the light strip, a dark one on the dark) it reads as a picture and never as a blank patch. The component gives each its aspect ratio and the width that fits the strip. */
export const thumbnail = style({
  imageRendering: "pixelated",
  outline: `${rem(1)} solid ${workbench.quiet}`,
  transition: "transform 180ms ease-out",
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

export const cardArrow = style({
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

/** The least height of a skeleton's filling part, in pixels. */
const SKELETON_FILL_MIN_PX = 120;

/** A skeleton that fills its page, as the page it stands for will. */
export const skeletonPage = style({ flex: 1, minHeight: 0 });

/** The part of a skeleton that takes the space left, as the world or the workspace will. */
export const skeletonFill = style({ flex: 1, minHeight: rem(SKELETON_FILL_MIN_PX) });

/** A narrow screen's panes: the world above the model's tabs, or the source alone. */
export const narrowPanes = style({
  display: "flex",
  flex: 1,
  flexDirection: "column",
  minHeight: 0,
});

/** The least height, in pixels, of the model's tabs on a narrow screen: the tab row. */
const NARROW_TABS_MIN_PX = 36;
/** The least share of a narrow screen's height, in hundredths, that the model's tabs keep under the world: room for the first parameters, whatever the world and the run controls take, since the world scrolls inside its own pane to give way. */
const NARROW_TABS_MIN_DVH = 30;

/** The world on a narrow screen, above the model's tabs: its own height when it fits, else less than that, scrolling inside itself so the tabs below keep their room. */
export const narrowStage = style([pane, { flex: "0 1 auto", minHeight: 0, overflowY: "auto" }]);

/** The model's tabs under the world on a narrow screen, scrolling inside themselves. */
export const narrowTabs = style({
  borderTop: `${rem(1)} solid ${workbench.divider}`,
  flex: 1,
  minHeight: `max(${rem(NARROW_TABS_MIN_PX)}, ${String(NARROW_TABS_MIN_DVH)}dvh)`,
  // The doubled class outranks the block display Mantine gives the root, which would let a tall panel push past the window instead of scrolling inside the tabs.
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
