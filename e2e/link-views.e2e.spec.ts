import { expect } from "@playwright/test";
import { diagnosedIn, observe, test } from "./support/stall-diagnostics.ts";
import { showOnly, viewFrame } from "./support/views.ts";

/** Opening the model page loads Blockly, the parsers and the engine on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;
/** How long one try of a link waits for the views it names: this only guards against a hang. */
const TRY_MS = 15_000;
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
  // A first visit at this width shows the blocks and the TypeScript, so turning the blocks off is one change of the views and the address names only the TypeScript once it settles.
  await showOnly(page, "TypeScript");
  // The address settles after a short pause and may change for other reasons before it names the views, so each try reads the address afresh and opens it in a fresh browser, which holds none of this visit's stored choices: what it shows comes from the link alone.
  await expect(async () => {
    const link = new URL(page.url()).hash;
    const fresh = await browser.newContext({ viewport: WIDE });
    try {
      const visit = await fresh.newPage();
      const diagnostics = await observe(visit);
      await diagnosedIn(diagnostics, async () => {
        await visit.goto(`/${link}`);
        await expect(viewFrame(visit, "TypeScript")).toBeVisible({ timeout: TRY_MS });
        await expect(
          visit.getByRole("region", { name: "Model editor" }).locator("section"),
        ).toHaveCount(1, { timeout: TRY_MS });
      });
    } finally {
      await fresh.close();
    }
  }).toPass({ timeout: OPEN_MS });
});
