import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import type { Page } from "@playwright/test";

/** A phone. */
const PHONE = { height: 812, width: 375 } as const;
/** The windows the model's panels must stay readable in: the phone, where they are tabs under the world, and the wider layouts, where they are docked panels. */
const WINDOWS = [PHONE, { height: 768, width: 1024 }, { height: 900, width: 1440 }] as const;
/** Opening a model on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;
/** The tabs under the world on a phone, as the user reads them. */
const TABS = ["Params", "Layers", "Inspect", "Plots", "Table"] as const;
/** The least height, in pixels, of an opened tab's panel that is on screen between the header and the status bar: room for the first rows of its content rather than a sliver. */
const MIN_VISIBLE_PX = 120;

/**
 * Opens a model and waits until its world is drawn and its tabs are laid out.
 * @param page - The page.
 * @param size - The window's size.
 */
async function openModel(page: Page, size: (typeof WINDOWS)[number]): Promise<void> {
  await page.setViewportSize(size);
  await page.goto("/#/model/life");
  await expect(page.locator('[data-world-ready="true"]')).toBeAttached({ timeout: OPEN_MS });
}

/**
 * The height of a box that shows between the header's bottom and the status bar's top, in pixels.
 * @param page - The page.
 * @param top - The box's top edge, in window coordinates.
 * @param height - The box's height.
 * @returns The height on screen, zero when none of it is.
 */
async function onScreenHeight(page: Page, top: number, height: number): Promise<number> {
  const header = await page.locator("header").first().boundingBox();
  const footer = await page.getByRole("contentinfo", { name: "Status bar" }).boundingBox();
  if (header === null || footer === null) {
    throw new Error("the header or the status bar is not laid out");
  }

  return Math.max(0, Math.min(top + height, footer.y) - Math.max(top, header.y + header.height));
}

for (const tab of TABS) {
  test(`opening the ${tab} tab on a phone brings its panel onto the screen`, async ({ page }) => {
    await openModel(page, PHONE);
    const trigger = page.getByRole("tab", { exact: true, name: tab });
    await trigger.click();
    await expect(trigger).toHaveAttribute("aria-selected", "true");
    const panel = page.getByRole("tabpanel", { name: tab });
    await expect(panel).toBeVisible();
    await expect
      .poll(async () => {
        const box = await panel.boundingBox();

        return box === null ? 0 : onScreenHeight(page, box.y, box.height);
      })
      .toBeGreaterThanOrEqual(MIN_VISIBLE_PX);
  });
}

test("the Params tab, already open, brings its panel onto the screen when pressed", async ({
  page,
}) => {
  await openModel(page, PHONE);
  await page.getByRole("tab", { exact: true, name: "Params" }).click();
  const panel = page.getByRole("tabpanel", { name: "Params" });
  await expect
    .poll(async () => {
      const box = await panel.boundingBox();

      return box === null ? 0 : onScreenHeight(page, box.y, box.height);
    })
    .toBeGreaterThanOrEqual(MIN_VISIBLE_PX);
});

for (const size of WINDOWS.slice(1)) {
  test(`the model's parameters are on screen without a press at ${String(size.width)}x${String(size.height)}`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await page.goto("/#/model/flocking");
    const slider = page.getByRole("slider", { name: "alignment" });
    await expect(slider).toBeVisible({ timeout: OPEN_MS });
    const box = await slider.boundingBox();
    if (box === null) {
      throw new Error("the alignment slider is not laid out");
    }
    expect(await onScreenHeight(page, box.y, box.height)).toBeGreaterThan(0);
  });
}
