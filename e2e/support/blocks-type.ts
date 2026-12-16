import type { Page } from "@playwright/test";

/** The least height in pixels of a block's text as drawn at the first frame. The type is drawn at about 18 px at the least scale of 0.9 in Chromium and Firefox and about 15.5 px in WebKit, which sizes its text boxes smaller; at the earlier least scale of 0.6 it is about 12 px and 10.3 px, below this. */
export const BLOCK_TEXT_MIN_PX = 14;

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
