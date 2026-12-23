import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";
import { HANG_GUARD_FRAMES, settleBox, settleColoursInPlace } from "./support/settle.ts";
import { test } from "./support/stall-diagnostics.ts";

/** How long each frame takes by the page's clock in these checks: two of them are already longer than the thirty seconds a guard on time would allow, as frames are on a software renderer that is far behind. */
const SLOW_FRAME_MS = 20_000;
/** The frames the page keeps changing for before it holds still, in the checks of a page that settles. */
const MOVING_FRAMES = 3;

/**
 * Gives the page one element and frames of its own, so that what a helper sees depends only on how many frames it has asked for and never on the machine: each frame moves the page's clock on by {@link SLOW_FRAME_MS}, changes the element's colour and position while the page is still moving, and runs at once.
 * @param page - The page.
 * @param movingFrames - How many frames change the element; `Infinity` for a page that never holds still.
 */
async function drivenPage(page: Page, movingFrames: number): Promise<void> {
  await page.setContent('<div id="target" style="transition: none; width: 10px">x</div>');
  await page.evaluate(`(() => {
    const target = document.getElementById("target");
    let clock = 0;
    let frames = 0;
    performance.now = () => clock;
    Date.now = () => clock;
    globalThis.requestAnimationFrame = (callback) => {
      queueMicrotask(() => {
        clock += ${String(SLOW_FRAME_MS)};
        frames += 1;
        if (frames <= ${String(movingFrames)}) {
          target.style.color = "rgb(" + (frames % 256) + ", 0, 0)";
          target.style.marginLeft = (frames % 256) + "px";
        }
        callback(clock);
      });
      return 0;
    };
  })()`);
}

const HELPERS = [
  { name: "colours", settle: async (page: Page) => settleColoursInPlace(page), what: "colours" },
  {
    name: "box",
    settle: async (page: Page) => settleBox(page.locator("#target")),
    what: "element",
  },
] as const;

for (const { name, settle, what } of HELPERS) {
  test(`the ${name} guard waits out a page that settles however long its frames take`, async ({
    page,
  }) => {
    await drivenPage(page, MOVING_FRAMES);
    await settle(page);
    // The wait went on past the last change, so it did not resolve by reading a page it had not seen move.
    await expect(page.locator("#target")).toHaveCSS("margin-left", `${String(MOVING_FRAMES)}px`);
  });

  test(`the ${name} guard gives up on a page that never holds still once it has seen its limit of frames`, async ({
    page,
  }) => {
    await drivenPage(page, Number.POSITIVE_INFINITY);
    await expect(settle(page)).rejects.toThrow(
      `the ${what} never held still in ${String(HANG_GUARD_FRAMES)} frames`,
    );
  });
}
