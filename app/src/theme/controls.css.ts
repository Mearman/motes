import { rem } from "@mantine/core";
import { style } from "@vanilla-extract/css";
import { TARGET_MIN_PX } from "../workbench/sizes.ts";

/** The width of the line round the selected item of a switch, in pixels. */
const SELECTED_LINE_PX = 1;

/** The edge of the selected item of a segmented switch or a row of toggles, drawn inside it, since its fill is too near the track's to be told by alone. */
export const SELECTED_EDGE = `inset 0 0 0 ${rem(SELECTED_LINE_PX)} var(--motes-switch-edge)`;

/** The mark of a segmented switch's selected item. The doubled class outranks the shadow Mantine draws round it. */
export const selectedSegment = style({ selectors: { "&&": { boxShadow: SELECTED_EDGE } } });

/** A button that closes what it stands in, never under the least target size, with its cross as large as the size it is given says. The doubled class outranks the size a component gives its own. */
export const closeTarget = style({
  selectors: { "&&": { minHeight: rem(TARGET_MIN_PX), minWidth: rem(TARGET_MIN_PX) } },
});
