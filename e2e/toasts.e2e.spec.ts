import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

/** Opening the model page on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;
/** The jump of the page's clock that takes it past a toast's countdown: far beyond it, so the check does not depend on the countdown's length. */
const PAST_THE_COUNTDOWN_MS = 3_600_000;
/** How long one try at seeing the toast gone waits, before the clock is jumped again. */
const TRY_MS = 1000;

/**
 * Opens a model's page with the clipboard stubbed to accept a link, and the page's clock the test's, so a toast's countdown passes by jumping the clock and not by waiting for it.
 * @param page - The page.
 */
async function open(page: Page): Promise<void> {
  await page.addInitScript(() => {
    Reflect.set(navigator, "clipboard", { writeText: async () => Promise.resolve() });
  });
  await page.goto("/#/model/life");
  await expect(page.getByRole("status", { name: "Snapshot digest" })).toBeVisible({
    timeout: OPEN_MS,
  });
  await page.clock.install();
}

test("a toast stays open however long its dismiss button holds the focus, and closes itself once the focus leaves", async ({
  page,
}) => {
  await open(page);
  await page.getByRole("button", { name: "Copy link" }).click();
  const toast = page.getByRole("alert").filter({ hasText: "Link copied to the clipboard." });
  await expect(toast).toBeVisible();
  await toast.getByRole("button", { name: "Dismiss" }).focus();
  // A toast whose countdown ended leaves in a transition of its own, which the second jump takes it through.
  await page.clock.fastForward(PAST_THE_COUNTDOWN_MS);
  await page.clock.fastForward(PAST_THE_COUNTDOWN_MS);
  await expect(toast).toBeVisible();
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
  });
  await expect(async () => {
    await page.clock.fastForward(PAST_THE_COUNTDOWN_MS);
    await expect(toast).toHaveCount(0, { timeout: TRY_MS });
  }).toPass({ timeout: OPEN_MS });
});
