import { rem } from "@mantine/core";
import { style } from "@vanilla-extract/css";
import { vars, workbench } from "../theme/theme.ts";
import { PHONE_QUERY } from "../theme/touch-targets.css.ts";
import { PHONE_BLOCKS_SOURCE_PX } from "../workbench/sizes.ts";

/** The Source panel, a container its header measures itself against. On a phone it keeps the height the blocks need whatever stands above it, and the page's column scrolls: a phone has no panel to enlarge, so a source panel squeezed short would show code in place of the blocks a reader chose, with nothing to say why. */
export const sourcePanel = style({
  containerType: "inline-size",
  minHeight: 0,
  "@media": { [PHONE_QUERY]: { minHeight: rem(PHONE_BLOCKS_SOURCE_PX) } },
});

/** Header row of the Source panel, underlined with the pane divider. */
export const sourceHeader = style({
  borderBottom: `${rem(1)} solid ${workbench.divider}`,
  paddingBottom: vars.spacing.xs,
});
