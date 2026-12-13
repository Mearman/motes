/** How the workspace first frames the program: as large as fits the width of the blocks its first screen shows, between these scales; the least is the smallest at which a block reads comfortably, with its top left corner a margin in from the workspace's, in pixels. */
export const FIRST_FRAME = { margin: 16, maxScale: 1, minScale: 0.9 } as const;
