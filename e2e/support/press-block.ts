import type { Locator, Page } from "@playwright/test";

/** How finely a block is searched for a point of its own, in pixels, and how far the point is from what is not the block: an engine may round a press to a whole pixel, which at an edge lands beside the block. */
const SEARCH_PX = 1;

/**
 * Presses a block where it is its own, clear of the blocks and fields it holds.
 * @param page - The page.
 * @param block - The block.
 * @throws Error when none of the block shows.
 */
export async function pressBlock(page: Page, block: Readonly<Locator>): Promise<void> {
  const id = await block.getAttribute("data-id");
  // Page script, as text: the checks are compiled without the DOM's types.
  const point = await page.evaluate<{ readonly x: number; readonly y: number } | null>(`(() => {
    const path = document.querySelector('[data-id=${JSON.stringify(id)}] > .blocklyPath');
    const box = path.getBoundingClientRect();
    const near = [-${String(SEARCH_PX)}, 0, ${String(SEARCH_PX)}];
    const own = (x, y) => near.every((dx) => near.every((dy) => document.elementFromPoint(x + dx, y + dy) === path));
    for (let y = box.top + ${String(SEARCH_PX)}; y < box.bottom; y += ${String(SEARCH_PX)}) {
      for (let x = box.left + ${String(SEARCH_PX)}; x < box.right; x += ${String(SEARCH_PX)}) {
        if (own(x, y)) return { x, y };
      }
    }
    return null;
  })()`);
  if (point === null) {
    throw new Error(`no point of the block ${String(id)} shows`);
  }
  await page.mouse.click(point.x, point.y);
}
