import type { Locator, Page } from "@playwright/test";

/** How many animation frames in a row the colours must hold still for before the page counts as settled. */
const STABLE_FRAMES = 2;
/** Gives up on a page whose colours never hold still, which would be a defect worth failing on; it only guards against a hang. */
const SETTLE_HANG_GUARD_MS = 30_000;

/**
 * Run in the page: resolves once no tooltip is open, no finite animation or transition is running and the colours of everything that transitions have held still for {@link STABLE_FRAMES} frames.
 * It is page script, so it is written as text, outside this file's types.
 */
const WAIT_FOR_SETTLE = `
(async (stableFrames, hangGuardMs) => {
  const signature = () => {
    const parts = [];
    for (const element of document.querySelectorAll("[style*='transition'], [role='tooltip']")) {
      const style = getComputedStyle(element);
      parts.push([element.id, style.opacity, style.color, style.backgroundColor, style.borderColor].join("|"));
    }
    parts.push(document.getAnimations().filter((animation) => animation.effect.getComputedTiming().iterations !== Infinity).length);
    parts.push(document.querySelectorAll("[role='tooltip']").length);
    return parts.join(";");
  };
  const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
  const started = performance.now();
  let previous;
  let stable = 0;
  while (stable < stableFrames) {
    if (performance.now() - started > hangGuardMs) {
      throw new Error("the colours never held still: " + signature());
    }
    await frame();
    const current = signature();
    const hasTooltip = document.querySelector("[role='tooltip']") !== null;
    const running = document.getAnimations().some((animation) => animation.effect.getComputedTiming().iterations !== Infinity);
    stable = current === previous && !hasTooltip && !running ? stable + 1 : 0;
    previous = current;
  }
})
`;

/**
 * Waits for the page's colours to settle so a check that samples them, such as axe's contrast rule, reads the colours the user ends up with and not a frame of a fade. The pointer is first moved off the page's controls: one resting on a button with a tooltip opens the tooltip after its delay, which then fades in while the check samples it.
 * @param page - The page.
 */
export async function settleColours(page: Page): Promise<void> {
  await page.mouse.move(0, 0);
  await settleColoursInPlace(page);
}

/**
 * Waits for the page's colours to settle with the pointer and focus where they are, for a surface that closes itself when neither the pointer nor the focus is on it: a toast closes after a few seconds, and the app holds it open while its dismiss button has the focus.
 * @param page - The page.
 */
export async function settleColoursInPlace(page: Page): Promise<void> {
  await page.evaluate(
    `${WAIT_FOR_SETTLE}(${String(STABLE_FRAMES)}, ${String(SETTLE_HANG_GUARD_MS)})`,
  );
}

/**
 * Run in the page with an element: resolves once the element's box has held still for the given number of animation frames. A box read before then can be one a floating panel (a popover, a menu) is about to leave, since such a panel is placed a frame after its content changes.
 */
const WAIT_FOR_BOX = `
(async (element, [stableFrames, hangGuardMs]) => {
  const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
  const started = performance.now();
  const read = () => { const box = element.getBoundingClientRect(); return [box.x, box.y, box.width, box.height].join(","); };
  let previous = read();
  let stable = 0;
  while (stable < stableFrames) {
    if (performance.now() - started > hangGuardMs) {
      throw new Error("the element never held still: " + previous);
    }
    await frame();
    const current = read();
    stable = current === previous ? stable + 1 : 0;
    previous = current;
  }
})
`;

/**
 * Waits for an element's box to hold still, so a check that reads where it is (its centre, what is drawn over it) reads where it ends up and not where it was a frame before a floating panel placed it.
 * @param control - The element's locator, resolved to one visible element.
 */
export async function settleBox(control: Readonly<Locator>): Promise<void> {
  await control.evaluate(WAIT_FOR_BOX, [STABLE_FRAMES, SETTLE_HANG_GUARD_MS]);
}
