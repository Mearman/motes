import { rem } from "@mantine/core";
import { style } from "@vanilla-extract/css";
import { vars, workbench } from "../theme/theme.ts";
import { PHONE_QUERY } from "../theme/touch-targets.css.ts";
import { PHONE_BLOCKS_SOURCE_PX } from "../workbench/sizes.ts";

/** The Source panel, a container its header measures itself against. */
export const sourcePanel = style({ containerType: "inline-size", minHeight: 0 });

/** The Source panel of a model that opens to be built in blocks. On a phone it keeps the height the blocks need whatever stands above it, and the page's column scrolls: squeezed under the hint that speaks of the blocks, a short phone would show code in their place. */
export const sourcePanelForBlocks = style([
  sourcePanel,
  { "@media": { [PHONE_QUERY]: { minHeight: rem(PHONE_BLOCKS_SOURCE_PX) } } },
]);

/** Header row of the Source panel, underlined with the pane divider. */
export const sourceHeader = style({
  borderBottom: `${rem(1)} solid ${workbench.divider}`,
  paddingBottom: vars.spacing.xs,
});
