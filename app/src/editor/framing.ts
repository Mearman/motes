import type * as Blockly from "blockly/core";

/** How the workspace first frames the program: as large as fits the width of the blocks its first screen shows, between these scales; the least is the smallest at which a block's text is still readable (the interface's size, a little under twelve pixels), with its top left corner a margin in from the workspace's, in pixels. */
export const FIRST_FRAME = { margin: 16, maxScale: 1, minScale: 0.7 } as const;

/**
 * Frames a workspace's blocks the first time it has a width, as a reader starts at the top of a file: scaled so the blocks the first screen shows fit its width, between {@link FIRST_FRAME}'s scales, with the blocks' top left corner in view. Where even the least scale cannot fit them, the least scale holds and the left edge stays in view, so every block shows its start and the rest is a scroll away.
 * @param workspace - The workspace.
 * @returns Whether it was framed, false while it has no width or no blocks.
 */
export function frameFirstScreen(workspace: Blockly.WorkspaceSvg): boolean {
  const { height, width } = workspace.getMetricsManager().getViewMetrics();
  const box = workspace.getBlocksBoundingBox();
  if (width <= 0 || box.right <= box.left) {
    return false;
  }
  // The first screen reaches furthest down at the least scale, so every block it could show is measured.
  const firstScreen = box.top + height / FIRST_FRAME.minScale;
  const right = Math.max(
    ...workspace
      .getTopBlocks(false)
      .flatMap((block) => block.getDescendants(false))
      .map((block) => block.getBoundingRectangleWithoutChildren())
      .filter((rect) => rect.top < firstScreen)
      .map((rect) => rect.right),
  );
  const scale = Math.min(
    FIRST_FRAME.maxScale,
    Math.max(FIRST_FRAME.minScale, (width - FIRST_FRAME.margin * 2) / (right - box.left)),
  );
  workspace.setScale(scale);
  workspace.scroll(FIRST_FRAME.margin - box.left * scale, FIRST_FRAME.margin - box.top * scale);

  return true;
}
