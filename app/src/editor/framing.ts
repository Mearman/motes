import type * as Blockly from "blockly/core";

/** How the workspace first frames the program: as large as fits the width of the blocks its first screen shows, between these scales; the least is the smallest at which a block reads comfortably, with its top left corner a margin in from the workspace's, in pixels. */
export const FIRST_FRAME = { margin: 16, maxScale: 1, minScale: 0.9 } as const;

/**
 * How far down the first screen reaches, at the least scale, where it reaches furthest: every block that starts above it may show in it.
 * @param workspace - The workspace, holding the highest of its blocks.
 * @returns The height in workspace units, or undefined while the workspace has no width or no blocks.
 */
export function firstScreenBottom(workspace: Blockly.WorkspaceSvg): number | undefined {
  const { height, width } = workspace.getMetricsManager().getViewMetrics();
  const box = workspace.getBlocksBoundingBox();

  return width <= 0 || box.right <= box.left ? undefined : box.top + height / FIRST_FRAME.minScale;
}

/**
 * Frames a workspace's blocks the first time it has a width, as a reader starts at the top of a file: scaled so the blocks the first screen shows fit its width, between {@link FIRST_FRAME}'s scales, with the blocks' top left corner in view. Where even the least scale cannot fit them, the least scale holds and the left edge stays in view, so every block shows its start and the rest is a scroll away.
 * @param workspace - The workspace.
 * @returns Whether it was framed, false while it has no width or no blocks.
 */
export function frameFirstScreen(workspace: Blockly.WorkspaceSvg): boolean {
  const firstScreen = firstScreenBottom(workspace);
  if (firstScreen === undefined) {
    return false;
  }
  const { width } = workspace.getMetricsManager().getViewMetrics();
  const box = workspace.getBlocksBoundingBox();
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
