import type { Page } from "@playwright/test";

/** The least height in pixels of a block's text as drawn: as large as the app's body text. The blocks' type is about 20 px at the scale of 1 and about 18 px at the least scale of the first frame, so a first frame scaled below the least readable one (0.6 draws it at about 12 px) is below this. */
export const BLOCK_TEXT_MIN_PX = 16;

/**
 * The scale the blocks are drawn at, as the workspace's block canvas carries it.
 * @param page - A page with the blocks drawn.
 * @returns The scale.
 */
export async function drawnScale(page: Page): Promise<number> {
  return Number(
    await page.evaluate(`(() => {
      const canvas = document.querySelector('section[aria-label="Blocks"] .blocklySvg > .blocklyWorkspace > .blocklyBlockCanvas');
      return /scale\\(([0-9.]+)\\)/u.exec(canvas.getAttribute("transform"))[1];
    })()`),
  );
}
