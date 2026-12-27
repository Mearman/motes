import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import type { Page } from "@playwright/test";

/** Opening the model page on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;
/** The jump of the page's clock that takes it past a toast's countdown: far beyond it, so the check does not depend on the countdown's length. */
const PAST_THE_COUNTDOWN_MS = 3_600_000;
/** How far on from the page's own time the clock is paused: the page's time keeps running until it is, so this only has to be more than a load can take between reading it and pausing. */
const PAUSE_AHEAD_MS = 10_000;
/** How much of the page's time passes after the toast is asked for, so its mounting timers run: far less than the countdown. */
const MOUNT_MS = 500;
/** How long one try at seeing the toast gone waits, before the clock is jumped again. */
const TRY_MS = 1000;

/**
 * Opens a model's page with the page's clock the test's, so a toast's countdown passes by jumping the clock and not by waiting for it.
 * @param page - The page.
 */
async function open(page: Page): Promise<void> {
  // A link the clipboard refuses is shown to be copied by hand in a toast that does not close itself, and engines differ in whether they refuse, so the clipboard takes every link.
  await page.addInitScript(() => {
    Reflect.set(navigator, "clipboard", { writeText: async () => Promise.resolve() });
  });
  await page.clock.install();
  await page.goto("/#/model/life");
  await expect(page.getByRole("status", { name: "Digest" })).toBeVisible({
    timeout: OPEN_MS,
  });
  const now = await page.evaluate<number>("Date.now()");
  await page.clock.pauseAt(new Date(now + PAUSE_AHEAD_MS));
}

test("a toast stays open however long its dismiss button holds the focus, and closes itself once the focus leaves", async ({
  page,
}) => {
  await open(page);
  await page.getByRole("button", { name: "Copy link" }).click();
  // The clock is paused, so the countdown has not begun to run down however long the test takes; this lets the toast's own mounting timers through, a fraction of the countdown.
  await page.clock.runFor(MOUNT_MS);
  const toast = page.getByRole("alert");
  await expect(toast).toBeVisible();
  await toast.getByRole("button", { name: "Dismiss" }).focus();
  // A toast whose countdown ended leaves in a transition of its own, which the second jump takes it through.
  await page.clock.fastForward(PAST_THE_COUNTDOWN_MS);
  await page.clock.fastForward(PAST_THE_COUNTDOWN_MS);
  await expect(toast).toBeVisible();
  await page.evaluate("document.activeElement.blur()");
  await expect(async () => {
    await page.clock.fastForward(PAST_THE_COUNTDOWN_MS);
    await expect(toast).toHaveCount(0, { timeout: TRY_MS });
  }).toPass({ timeout: OPEN_MS });
});

/** The windows the longest toast is held to: a phone's and a small desktop's. */
const WINDOWS = [
  { height: 667, width: 375 },
  { height: 800, width: 1280 },
] as const;

/** Has the browser refuse to keep a model, with a reason of several lines at a toast's width. */
const REFUSE_MODELS = `
  const keep = Storage.prototype.setItem;
  Storage.prototype.setItem = function (key, value) {
    if (key.startsWith("motes-my-model:")) {
      throw new Error("The browser refused to keep the entry because everything this site may keep on the device is already in use, so something kept earlier has to be deleted before another can be added.");
    }
    keep.call(this, key, value);
  };
`;

/** How far the toast shown lies past each edge of the window, in pixels, by the edge's name; none for one wholly inside. */
const PAST_THE_WINDOW = `(() => {
  const box = document.querySelector('[role="alert"]').getBoundingClientRect();
  const past = {
    bottom: box.bottom - document.documentElement.clientHeight,
    left: -box.left,
    right: box.right - document.documentElement.clientWidth,
    top: -box.top,
  };
  return Object.entries(past).filter(([, by]) => by > 0).map(([edge, by]) => edge + " by " + by);
})()`;

for (const size of WINDOWS) {
  test(`the toast that says why a model was not saved lies inside a ${String(size.width)} px window`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await page.addInitScript(REFUSE_MODELS);
    await page.goto("/#/model/life");
    await page.getByRole("button", { name: "Copy to My models" }).click({ timeout: OPEN_MS });
    const toast = page.getByRole("alert").filter({ hasText: "The model was not saved:" });
    await expect(toast).toBeVisible();
    // A toast closes itself after a few seconds unless it holds the focus.
    await toast.getByRole("button", { name: "Dismiss" }).focus();
    await expect.poll(async () => page.evaluate(PAST_THE_WINDOW)).toEqual([]);
  });
}
