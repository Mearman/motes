import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import { waitForBlocksWhole } from "./support/blocks-whole.ts";

const DESKTOP = { height: 900, width: 1440 } as const;
/** Opening a model and drawing its blocks on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;
/** Models whose first frame reaches the workspace's foot, where the horizontal scrollbar is drawn. */
const MODELS = ["life", "life-cubic"] as const;

for (const id of MODELS) {
  test(`the ${id} blocks' first frame draws no scrollbar across a block's words while the pointer is elsewhere`, async ({
    page,
  }) => {
    await page.setViewportSize(DESKTOP);
    await page.goto(`/#/model/${id}`);
    await expect(page.locator(`[data-document="${id}"][data-ready="true"]`)).toBeAttached({
      timeout: OPEN_MS,
    });
    await waitForBlocksWhole(page, OPEN_MS);
    // The pointer rests on the page's heading, away from the workspace.
    await page.getByRole("heading", { level: 1 }).hover();
    // Page script, as text: the checks are compiled without the DOM's types. A scrollbar counts while it is drawn: neither it nor any element above it is transparent or hidden.
    const crossed = await page.evaluate<number>(`(() => {
      const drawn = (element) => {
        for (let node = element; node !== null; node = node.parentElement) {
          const style = getComputedStyle(node);
          if (Number(style.opacity) === 0 || style.visibility === "hidden" || style.display === "none") {
            return false;
          }
        }
        return true;
      };
      const bars = [...document.querySelectorAll(".blocklyScrollbarHandle")]
        .filter(drawn)
        .map((handle) => handle.getBoundingClientRect())
        .filter((box) => box.width > 0 && box.height > 0);
      const words = [...document.querySelectorAll(".blocklyBlockCanvas .blocklyText")]
        .map((text) => text.getBoundingClientRect())
        .filter((box) => box.width > 0);
      return words.filter((word) =>
        bars.some((bar) => word.left < bar.right && word.right > bar.left && word.top < bar.bottom && word.bottom > bar.top),
      ).length;
    })()`);
    expect(crossed, "words of blocks under a drawn scrollbar").toBe(0);
  });
}
