import type { ScrollAreaProps } from "@mantine/core";

/**
 * The viewport of a scroll area that holds a table or a log: a region named for what it holds that takes the keyboard's focus, so it scrolls by the arrow keys even when nothing inside it is focusable (WCAG 2.2 SC 2.1.1 Keyboard, which axe checks as `scrollable-region-focusable`).
 * @param label - What the region holds.
 * @returns The viewport's properties.
 */
export function scrollRegion(label: string): NonNullable<ScrollAreaProps["viewportProps"]> {
  return { "aria-label": label, role: "region", tabIndex: 0 };
}
