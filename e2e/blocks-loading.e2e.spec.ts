import AxeBuilder from "@axe-core/playwright";
import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import type { Locator, Page } from "@playwright/test";

/** The largest model's document, drawn hat by hat over seconds, so the loading state is on screen long enough to read. */
const LARGEST = "#/model/heavens-river";
const WINDOW = { height: 900, width: 1440 } as const;
/** How soon after the blocks view opens its loading state must show, in milliseconds. */
const SHOWN_WITHIN_MS = 1000;
/** A lazily loaded page on a loaded machine is slow to open; this only guards against a hang. */
const PAGE_OPEN_MS = 60_000;
/** How often the status is read while the hats are drawn, in milliseconds: often enough to see the count move between hats. */
const POLL_MS = 50;
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
/** What the status says while the hats are drawn: how many are drawn of how many there are. */
const PROGRESS = /^Drawing the blocks, \d+ of \d+ hats$/u;

/**
 * Opens the largest model and returns the blocks host and the status that names the blocks, as soon as the host is in the page.
 * @param page - The page.
 * @returns The host and the status.
 */
async function openLargest(page: Page): Promise<{ host: Locator; status: Locator }> {
  await page.setViewportSize(WINDOW);
  await page.goto(`/${LARGEST}`);
  const host = page.locator('div[role="region"][aria-label="Block workspace"]');
  await host.waitFor({ state: "attached", timeout: PAGE_OPEN_MS });

  return { host, status: page.getByRole("status").filter({ hasText: "Drawing the blocks" }) };
}

test("a status naming the blocks shows within a second of the blocks view opening, counts the hats and goes when the blocks are whole", async ({
  page,
}) => {
  const { host, status } = await openLargest(page);
  await expect(status).toBeVisible({ timeout: SHOWN_WITHIN_MS });
  await expect(status).toHaveText(PROGRESS);
  const seen = new Set<string>();
  await expect
    .poll(
      async () => {
        const text = await status.textContent({ timeout: SHOWN_WITHIN_MS }).catch(() => null);
        if (text !== null) {
          seen.add(text);
        }

        return host.getAttribute("data-drawing");
      },
      { intervals: [POLL_MS], timeout: PAGE_OPEN_MS },
    )
    .toBe("false");
  // Hats are drawn one at a time, so the count moves: a status that only said "drawing" would leave a long draw looking stuck.
  expect(seen.size).toBeGreaterThan(1);
  await expect(status).toHaveCount(0);
});

for (const scheme of ["light", "dark"] as const) {
  test(`the loading status has no accessibility violation, contrast included, in the ${scheme} scheme`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: scheme });
    const { status } = await openLargest(page);
    await expect(status).toBeVisible({ timeout: SHOWN_WITHIN_MS });
    const results = await new AxeBuilder({ page })
      .include('[role="status"]')
      .withTags(WCAG_TAGS)
      .analyze();
    expect(results.violations).toEqual([]);
  });
}

test("the loading status is visible when the browser draws with the user's own colours", async ({
  page,
}) => {
  await page.emulateMedia({ forcedColors: "active" });
  const { status } = await openLargest(page);
  await expect(status).toBeVisible({ timeout: SHOWN_WITHIN_MS });
  await expect(status).toHaveText(PROGRESS);
});
