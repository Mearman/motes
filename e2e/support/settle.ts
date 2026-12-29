import type { Locator, Page } from "@playwright/test";

/** How many animation frames in a row the colours must hold still for before the page counts as settled. */
const STABLE_FRAMES = 2;
/** The frames a second a browser draws at, which turns the length of motion the guard allows into frames. */
const FRAMES_PER_SECOND = 60;
/** The longest a page may keep moving, as seconds of frames at {@link FRAMES_PER_SECOND}: far longer than any fade or placement, so only a page that is never going to hold still reaches it. */
const MOTION_LIMIT_SECONDS = 30;
/**
 * The frames a wait looks at before it gives up on a page that never holds still, which is a defect worth failing on. It is counted in frames and not in time, so that a renderer taking seconds over each frame is given as many looks at the page as a fast one. A page that stops drawing frames altogether is left to the test's own timeout.
 */
export const HANG_GUARD_FRAMES = FRAMES_PER_SECOND * MOTION_LIMIT_SECONDS;

/** Whether a tooltip may be open once the page counts as settled: a check of a control's own colours waits for it to go, and a check of the tooltip, or of a surface under a resting pointer, does not. */
export type TooltipsOpen = "allowed" | "gone";

/** Which surfaces may be open once the page counts as settled. */
interface OpenSurfaces {
  readonly tooltips: TooltipsOpen;
  /** Whether a toast that nothing keeps open may be: it closes by itself, so it can start to fade as soon as the page is read. One that holds the focus stays, so it always may. */
  readonly toasts: "allowed" | "gone";
}

/**
 * Run in the page: resolves once no tooltip is open and no toast is about to close, unless one may be, no finite animation or transition is running and the colours of everything that transitions have held still for {@link STABLE_FRAMES} frames.
 * It is page script, so it is written as text, outside this file's types.
 */
const WAIT_FOR_SETTLE = `
(async (stableFrames, frameLimit, tooltipsAllowed, toastsAllowed) => {
  const closingToasts = () => [...document.querySelectorAll(".mantine-Notification-root")].filter((toast) => !toast.contains(document.activeElement)).length;
  const signature = () => {
    const parts = [];
    for (const element of document.querySelectorAll("[style*='transition'], [role='tooltip']")) {
      const style = getComputedStyle(element);
      parts.push([element.id, style.opacity, style.color, style.backgroundColor, style.borderColor].join("|"));
    }
    parts.push(document.getAnimations().filter((animation) => animation.effect.getComputedTiming().iterations !== Infinity).length);
    parts.push(document.querySelectorAll("[role='tooltip']").length);
    parts.push(closingToasts());
    return parts.join(";");
  };
  const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
  let previous;
  let changed = "nothing";
  let stable = 0;
  let frames = 0;
  while (stable < stableFrames) {
    if (frames === frameLimit) {
      throw new Error("the colours never held still in " + frames + " frames: " + previous + " (last change from " + changed + ")");
    }
    await frame();
    frames += 1;
    const current = signature();
    const hasTooltip = document.querySelector("[role='tooltip']") !== null;
    const running = document.getAnimations().some((animation) => animation.effect.getComputedTiming().iterations !== Infinity);
    stable = current === previous && (tooltipsAllowed || !hasTooltip) && (toastsAllowed || closingToasts() === 0) && !running ? stable + 1 : 0;
    if (previous !== undefined && current !== previous) {
      changed = previous;
    }
    previous = current;
  }
})
`;

/**
 * Runs {@link WAIT_FOR_SETTLE} in the page.
 * @param page - The page.
 * @param open - What may be open once the page counts as settled.
 */
async function waitForSettle(page: Page, open: OpenSurfaces): Promise<void> {
  await page.evaluate(
    `${WAIT_FOR_SETTLE}(${String(STABLE_FRAMES)}, ${String(HANG_GUARD_FRAMES)}, ${String(open.tooltips === "allowed")}, ${String(open.toasts === "allowed")})`,
  );
}

/**
 * Waits for the page's colours to settle so a check that samples them, such as axe's contrast rule, reads the colours the user ends up with and not a frame of a fade. The pointer is first moved off the page's controls: one resting on a button with a tooltip opens the tooltip after its delay, which then fades in while the check samples it. With the pointer away, a toast counts down and fades, so one the focus does not hold open is waited out.
 * @param page - The page.
 */
export async function settleColours(page: Page): Promise<void> {
  await page.mouse.move(0, 0);
  await waitForSettle(page, { toasts: "gone", tooltips: "gone" });
}

/**
 * Waits for the page's colours to settle with the pointer where it is, for a surface that closes itself when the pointer is not on it: a toast closes after a few seconds, and Mantine holds it open while the pointer rests on it.
 * @param page - The page.
 * @param tooltips - Whether a tooltip may stay open; none may when left out.
 */
export async function settleColoursInPlace(
  page: Page,
  tooltips: TooltipsOpen = "gone",
): Promise<void> {
  await waitForSettle(page, { toasts: "allowed", tooltips });
}

/** The page's own function, declared here because the checks are compiled without the DOM's types. */
declare function requestAnimationFrame(callback: () => void): number;

/**
 * Waits for the page's next animation frame, by when everything already queued for a frame has run.
 * @param page - The page.
 */
export async function nextFrame(page: Page): Promise<void> {
  await page.evaluate(
    async () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(resolve);
      }),
  );
}

/** An element of the page, as far as {@link waitForBox} reads it. */
interface Boxed {
  readonly getBoundingClientRect: () => {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
}

/** When a wait for a box stops looking. */
interface BoxLimits {
  /** The frames in a row the box must hold still for. */
  readonly stableFrames: number;
  /** The frames looked at before giving up. */
  readonly frameLimit: number;
}

/**
 * Run in the page with an element: resolves once the element's box has held still for the given number of animation frames. A box read before then can be one a floating panel (a popover, a menu) is about to leave, since such a panel is placed a frame after its content changes. It is a function and not text, since a locator calls a function with its element and only evaluates text, which for a function's text makes the function and never calls it. The page is sent its source alone, so it uses nothing outside itself.
 * @param element - The element.
 * @param limits - When to stop looking.
 * @returns When the box has held still.
 * @throws Error when the box has not held still within the frames looked at.
 */
async function waitForBox(element: Boxed, limits: BoxLimits): Promise<void> {
  const read = () => {
    const box = element.getBoundingClientRect();

    return [box.x, box.y, box.width, box.height].join(",");
  };

  return new Promise((resolve, reject) => {
    let previous = read();
    let stable = 0;
    let frames = 0;
    const look = () => {
      frames += 1;
      const current = read();
      stable = current === previous ? stable + 1 : 0;
      previous = current;
      if (stable === limits.stableFrames) {
        resolve();
      } else if (frames === limits.frameLimit) {
        reject(new Error(`the element never held still in ${String(frames)} frames: ${current}`));
      } else {
        requestAnimationFrame(look);
      }
    };
    requestAnimationFrame(look);
  });
}

/**
 * Waits for an element's box to hold still, so a check that reads where it is (its centre, what is drawn over it) reads where it ends up and not where it was a frame before a floating panel placed it.
 * @param control - The element's locator, resolved to one visible element.
 */
export async function settleBox(control: Readonly<Locator>): Promise<void> {
  await control.evaluate(waitForBox, {
    frameLimit: HANG_GUARD_FRAMES,
    stableFrames: STABLE_FRAMES,
  });
}
