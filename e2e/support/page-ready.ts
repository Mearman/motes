import { expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

/** The mark of a page that waits for its code or its model, which is headed as the open page may be (`app/src/components/states.tsx`). */
const LOADING = "[data-page-loading]";

/**
 * The heading of a page: its one heading of the first level.
 * @param page - The page.
 * @param name - The heading's whole text.
 * @returns The heading.
 */
export function pageHeading(page: Page, name: string): Locator {
  return page.getByRole("heading", { exact: true, level: 1, name });
}

/**
 * Waits until a page is open, not only headed: a page is headed from the first thing it draws, often by the heading it keeps, so a check that reads the page as it stands waits for what it loads as well.
 * @param page - The page.
 * @param name - The open page's heading.
 * @param timeout - How long the page may take to open, in milliseconds.
 */
export async function pageReady(page: Page, name: string, timeout: number): Promise<void> {
  const heading = pageHeading(page, name);
  // Nothing is marked as loading before the app draws the page, so the heading is waited for first; the mark goes in the same render as the open page's heading comes.
  await expect(heading).toBeVisible({ timeout });
  await expect(page.locator(LOADING)).toHaveCount(0, { timeout });
  await expect(heading).toBeVisible({ timeout });
}
