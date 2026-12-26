import type * as Blockly from "blockly/core";

/** The space left between a block brought back into view and the edge it had passed, in workspace units: what Blockly leaves when it scrolls to a block. A block that fits the view with less than this to spare on both sides has what there is shared between them. A block that passes an edge by no more than this still counts as in view, so a block as large as the view is not dropped for its margin. */
const MARGIN = 10;

/** The sides of a block or of the view, in workspace units, as Blockly's own rectangle has them. */
export type Sides = Readonly<Pick<Blockly.utils.Rect, "bottom" | "left" | "right" | "top">>;

/** One axis of a rectangle. */
interface Span {
  readonly end: number;
  readonly start: number;
}

function across({ left, right }: Sides): Span {
  return { end: right, start: left };
}

function down({ bottom, top }: Sides): Span {
  return { end: bottom, start: top };
}

function spanInView(block: Span, view: Span): boolean {
  const fits = block.end - block.start <= view.end - view.start;

  return (
    block.start >= view.start - MARGIN &&
    (fits ? block.end <= view.end + MARGIN : block.start < view.end)
  );
}

function spanScroll(block: Span, view: Span): number {
  if (block.start >= view.start && block.end <= view.end) {
    return 0;
  }
  const spare = view.end - view.start - (block.end - block.start);
  const margin = spare < 0 ? MARGIN : Math.min(MARGIN, spare / 2);

  // A block past the view's end is brought in by its end, unless it is longer than the view, which its start would then go out of.
  return block.start < view.start || spare < 0
    ? block.start - margin - view.start
    : block.end + margin - view.end;
}

/**
 * Whether a reader has a block in view: the whole of it on each axis the view has room for it on, and its start, where it is read from, on an axis it is longer than the view on.
 * @param block - The block's sides.
 * @param view - The view's sides.
 * @returns Whether it is in view.
 */
export function inView(block: Sides, view: Sides): boolean {
  return spanInView(across(block), across(view)) && spanInView(down(block), down(view));
}

/**
 * The least the view has to move for a block to be in it, in the sense of {@link inView}.
 * @param block - The block's sides.
 * @param view - The view's sides.
 * @returns How far the view moves right and down, in workspace units; zero on an axis the block is whole in.
 */
export function scrollToHold(
  block: Sides,
  view: Sides,
): { readonly x: number; readonly y: number } {
  return { x: spanScroll(across(block), across(view)), y: spanScroll(down(block), down(view)) };
}

/** The sides of the part of a workspace that shows, right of its toolbox, in workspace units. */
function viewOf(workspace: Blockly.WorkspaceSvg): Sides {
  const { height, left, top, width } = workspace.getMetricsManager().getViewMetrics(true);

  return { bottom: top + height, left, right: left + width, top };
}

/**
 * Moves or scales the view of a workspace and keeps the blocks looked at in it. A block out of view beforehand is left out of it, so a reader who scrolled away is not taken back. Blockly's own `scrollBoundsIntoView` does nothing while a gesture is under way, as a pinch is, so the scroll is worked out here.
 * @param workspace - The workspace.
 * @param blocks - The blocks to keep, the one that matters most first: where the view cannot hold them all, the first stays.
 * @param move - What moves or scales the view.
 */
export function holdInView(
  workspace: Blockly.WorkspaceSvg,
  blocks: readonly Blockly.BlockSvg[],
  move: () => void,
): void {
  const before = viewOf(workspace);
  const held = blocks.filter((block) =>
    inView(block.getBoundingRectangleWithoutChildren(), before),
  );
  move();
  // The last to be brought into view is sure to be in it.
  for (const block of held.toReversed()) {
    const { x, y } = scrollToHold(block.getBoundingRectangleWithoutChildren(), viewOf(workspace));
    if (x !== 0 || y !== 0) {
      const scale = workspace.getScale();
      workspace.scroll(workspace.scrollX - x * scale, workspace.scrollY - y * scale);
    }
  }
}
