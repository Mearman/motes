import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";

/** How long the palette may take to fill after the editor shows a language: the worker starts, loads the library declarations and the language service checks the source. */
const PALETTE_FILL_MS = 120_000;

/**
 * The names the editor's palette offers, read from the toolbox's Names category as the editor draws it. This is the one place the checks know how the palette is shown, so a different editor retargets it here and nowhere else.
 * @param page - The page showing the model's editor.
 * @returns The names offered, best first; empty while the palette has none to show.
 */
async function paletteNames(page: Page): Promise<string[]> {
  const category = page.locator(".blocklyToolboxCategory", { hasText: "Names" });
  if ((await category.count()) === 0) {
    return [];
  }
  await category.first().click();

  return page.locator(".blocklyFlyout .blocklyDraggable").allTextContents();
}

/**
 * Waits for the editor's palette to offer a name, which it does only once the palette has been built from the language's declarations.
 * @param page - The page showing the model's editor.
 * @param name - A name only a filled palette holds, as the editor draws it.
 */
export async function expectPaletteName(page: Page, name: string): Promise<void> {
  await expect.poll(async () => paletteNames(page), { timeout: PALETTE_FILL_MS }).toContain(name);
}
