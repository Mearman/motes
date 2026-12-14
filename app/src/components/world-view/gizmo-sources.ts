/**
 * The theme colours the three-dimensional views draw their gizmo's axes (across, up, in depth) and the box's edges with, as CSS colours that follow the colour scheme: the light scheme takes a darker shade of each, since the palette's mid shades fall below the 3:1 contrast of graphical objects (WCAG 2.2 SC 1.4.11) on the light stage. This module imports nothing, so the contrast check can read the same values.
 */
export const GIZMO_SOURCES = {
  axes: [
    "light-dark(var(--mantine-color-red-8), var(--mantine-color-red-6))",
    "light-dark(var(--mantine-color-green-9), var(--mantine-color-green-6))",
    "light-dark(var(--mantine-color-blue-8), var(--mantine-color-blue-6))",
  ],
  frame: "var(--mantine-color-dimmed)",
} as const;
