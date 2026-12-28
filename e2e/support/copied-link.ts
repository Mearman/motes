import type { Page } from "@playwright/test";

/** Where the page's copy of the link is kept, in place of the clipboard, which Playwright can read in Chromium only. */
const COPIED = "motesCopiedLink";

/**
 * Keeps what the page copies to the clipboard where the check can read it in every engine.
 * @param page - The page, before it navigates.
 */
export async function captureCopies(page: Page): Promise<void> {
  await page.addInitScript({
    content: `Object.defineProperty(navigator.clipboard, "writeText", {
      value: async (text) => { globalThis.${COPIED} = text; },
    });`,
  });
}

/**
 * Has the clipboard refuse whatever the page copies, in every engine.
 * @param page - The page, before it navigates.
 */
export async function refuseCopies(page: Page): Promise<void> {
  await page.addInitScript({
    content: `Object.defineProperty(navigator.clipboard, "writeText", {
      value: async () => { throw new Error("no"); },
    });`,
  });
}

/**
 * The last link the page copied.
 * @param page - The page.
 * @returns The link, or undefined while none has been copied.
 */
export async function copiedLink(page: Page): Promise<string | undefined> {
  const copied: unknown = await page.evaluate(`globalThis.${COPIED}`);

  return typeof copied === "string" ? copied : undefined;
}
