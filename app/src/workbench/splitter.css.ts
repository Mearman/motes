import { rem } from "@mantine/core";
import { style } from "@vanilla-extract/css";
import { vars, workbench } from "../theme/theme.ts";
import { TARGET_MIN_PX } from "./sizes.ts";

/** How far the grip reaches past the visible line on each side, in pixels, so it is easy to catch with a pointer. It reaches across the line only, never along it: along it the grip would overhang the window's edge, where scrolling a focused control into view moves the whole page. */
const GRIP_PX = 4;
/** The side of the square at the middle of the line that takes the pointer as well, in pixels: the strip along the rest of the line is narrower than the least target size, so that it covers no more of the panes beside it. */
const HANDLE = rem(TARGET_MIN_PX);
/** The width of the bar that marks the square, in pixels. */
const HANDLE_BAR_PX = 4;
/** The width of the focus ring around a focused separator, in pixels. */
const FOCUS_RING_PX = 3;
const GRIP = rem(GRIP_PX);
const LINE = rem(1);

/** The separator between two panes: a hairline with a short bar at its middle, which take the primary colour when hovered, dragged or focused by keyboard, with no outline of its own, as a ring is drawn instead. */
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
    "&::before": {
      backgroundClip: "content-box",
      // Its corners are square: a rounded corner takes no pointer, which would leave less than a whole target.
      backgroundColor: "inherit",
      boxSizing: "border-box",
      content: '""',
      height: HANDLE,
      insetBlockStart: `calc(50% - ${HANDLE} / 2)`,
      insetInlineStart: `calc(50% - ${HANDLE} / 2)`,
      position: "absolute",
      width: HANDLE,
    },
    '&[data-orientation="vertical"]::before': {
      paddingInline: `calc((${HANDLE} - ${rem(HANDLE_BAR_PX)}) / 2)`,
    },
    '&[data-orientation="horizontal"]::before': {
      paddingBlock: `calc((${HANDLE} - ${rem(HANDLE_BAR_PX)}) / 2)`,
    },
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
