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

/** The strip a card's thumbnail sits on, in the stage's colour so every picture has the same backdrop. */
export const thumbnailFrame = style({
  alignItems: "center",
  aspectRatio: "16 / 10",
  backgroundColor: workbench.stage,
  display: "flex",
  justifyContent: "center",
  overflow: "hidden",
});

/** A picture drawn a cell to a pixel, scaled up without smoothing so cells stay crisp. */
export const thumbnail = style({
  height: "100%",
  imageRendering: "pixelated",
  objectFit: "contain",
  width: "100%",
});

/** The coloured dot before a category's heading, as Scratch colours its block categories. */
export const categoryDot = style({
  borderRadius: "50%",
  display: "inline-block",
  flex: "none",
  height: rem(DOT_PX),
  width: rem(DOT_PX),
});

/** A pane of the model page that scrolls on its own. */
export const pane = style({
  minHeight: 0,
  minWidth: 0,
  overflow: "auto",
  selectors: { "&[hidden]": { display: "none" } },
});

/** The model page: the pane switch on a narrow screen above the panes. */
export const page = style({
  display: "flex",
  flex: 1,
  flexDirection: "column",
  minHeight: 0,
});

/** The model page's panes side by side, filling the main area. */
export const panes = style({
  display: "flex",
  flex: 1,
  minHeight: 0,
});

/** The running model's pane, which takes what the source leaves. */
export const stagePane = style([pane, { flex: 1, padding: vars.spacing.md }]);

/** The source pane, sized by its separator. */
export const sourcePane = style([pane, { flex: "none", padding: vars.spacing.sm }]);

/** A pane shown alone, filling the area. */
export const fullPane = style([pane, { flex: 1, padding: vars.spacing.md }]);

/** The centred state of a page that is loading or cannot be shown. */
export const centred = style({
  alignItems: "center",
  display: "flex",
  flex: 1,
  justifyContent: "center",
  padding: vars.spacing.xl,
});
