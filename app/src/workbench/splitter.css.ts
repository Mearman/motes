import { rem } from "@mantine/core";
import { style } from "@vanilla-extract/css";
import { vars, workbench } from "../theme/theme.ts";

/** How far the grip reaches past the visible line on each side, in pixels, so it is easy to catch with a pointer. It reaches across the line only, never along it: along it the grip would overhang the window's edge, where scrolling a focused control into view moves the whole page. */
const GRIP_PX = 4;
/** The width of the focus ring around a focused separator, in pixels. */
const FOCUS_RING_PX = 3;
const GRIP = rem(GRIP_PX);
const LINE = rem(1);

/** The separator between two panes: a hairline that takes the primary colour when hovered, dragged or focused by keyboard, with no outline of its own, as its ring is drawn instead. */
export const splitter = style({
  backgroundColor: workbench.divider,
  flex: "none",
  position: "relative",
  outline: "none",
  touchAction: "none",
  transition: "background-color 120ms ease-out",
  zIndex: 1,
  selectors: {
    "&::after": { content: '""', position: "absolute" },
    '&[data-orientation="vertical"]': { cursor: "col-resize", width: LINE },
    '&[data-orientation="vertical"]::after': { insetBlock: 0, insetInline: `calc(-1 * ${GRIP})` },
    '&[data-orientation="horizontal"]': { cursor: "row-resize", height: LINE },
    '&[data-orientation="horizontal"]::after': { insetBlock: `calc(-1 * ${GRIP})`, insetInline: 0 },
    "&:hover, &[data-dragging]": { backgroundColor: vars.colors.primaryColors.filled },
    "&:focus-visible": {
      backgroundColor: vars.colors.primaryColors.filled,
      boxShadow: `0 0 0 ${rem(FOCUS_RING_PX)} ${vars.colors.primaryColors.light}`,
    },
  },
  "@media": { "(prefers-reduced-motion: reduce)": { transition: "none" } },
});
