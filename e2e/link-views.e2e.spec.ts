import { expect, test } from "@playwright/test";
import { showOnly, viewFrame } from "./support/views.ts";

/** Opening the model page loads Blockly, the parsers and the engine on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;
/** A window wide enough for a first visit to show two views beside the world. */
const WIDE = { height: 1080, width: 1920 };

test("a link reproduces the editor's views: the address names them, and a fresh visit to it shows them", async ({
  browser,
  page,
}) => {
  await page.setViewportSize(WIDE);
  await page.goto("/#/model/life");
  await expect(page.getByRole("region", { name: "Model editor" })).toBeVisible({
    timeout: OPEN_MS,
  });
  // The address follows the page's state after a short pause: a run's link of the first visit's views, then one that names the views chosen.
  await expect.poll(() => new URL(page.url()).hash, { timeout: OPEN_MS }).toMatch(/^#\/run\//u);
  const before = new URL(page.url()).hash;
  // A first visit at this width shows the blocks and the TypeScript, so turning the blocks off is one change of the views and the address names only the TypeScript once it settles; turning a third view on first would pass through a link of another pair.
  await showOnly(page, "TypeScript");
  await expect.poll(() => new URL(page.url()).hash, { timeout: OPEN_MS }).not.toBe(before);
  const link = new URL(page.url()).hash;

  // A fresh browser holds none of this visit's stored choices, so what it shows comes from the link alone.
  const fresh = await browser.newContext({ viewport: WIDE });
  const visit = await fresh.newPage();
  await visit.goto(`/${link}`);
  await expect(viewFrame(visit, "TypeScript")).toBeVisible({ timeout: OPEN_MS });
  await expect(visit.getByRole("region", { name: "Model editor" }).locator("section")).toHaveCount(
    1,
  );
  await fresh.close();
});
