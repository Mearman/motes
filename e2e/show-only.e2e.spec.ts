import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import { showOnly } from "./support/views.ts";

/** Opening the model page on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;
/** A window wide enough for the editor to show two views beside the world. */
const WIDE = { height: 1080, width: 1920 };
/** How many times the check is made: before the editor's first measure lands a page offers a switcher, and a pick made then once left a second view shown in about one visit in ten under a faked clock. */
const VISITS = 12;

for (let visit = 1; visit <= VISITS; visit += 1) {
  test(`showing one view leaves one view, visit ${String(visit)}`, async ({ page }) => {
    // A faked clock delays the frames in which the editor is measured.
    await page.clock.install();
    await page.setViewportSize(WIDE);
    await page.goto("/#/model/life");
    await expect(page.getByRole("status", { name: "Snapshot digest" })).toBeVisible({
      timeout: OPEN_MS,
    });
    await showOnly(page, "TypeScript");
    const editor = page.getByRole("region", { name: "Model editor" });
    await expect(editor.locator("section")).toHaveCount(1);
    await expect(
      editor.getByRole("group", { name: "Views" }).getByRole("button", { pressed: true }),
    ).toHaveText("TypeScript");
  });
}
