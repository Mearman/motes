import { style } from "@vanilla-extract/css";

/** The Source panel's width in pixels below which its header keeps to one row by showing its title and its Run button's word only to assistive technology. */
const COMPACT_HEADER_PX = 520;
const COMPACT = `(max-width: ${String(COMPACT_HEADER_PX)}px)`;

/** The Source panel, a container its header measures itself against. */
export const sourcePanel = style({ containerType: "inline-size" });

/** A part of the header that is read by assistive technology but not drawn in a narrow panel. */
export const compactHidden = style({
  "@container": {
    [COMPACT]: {
      clipPath: "inset(50%)",
      height: 1,
      overflow: "hidden",
      position: "absolute",
      whiteSpace: "nowrap",
      width: 1,
    },
  },
});
