import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import type { Page } from "@playwright/test";

/** The phone windows the model page is read in: tall, and short enough that the world and its readouts together outrun the window. */
const PHONES = [
  { height: 800, width: 375 },
  { height: 667, width: 375 },
] as const;
/** The models whose worlds are drawn as a flat picture, a flat grid, a globe, a box and a hypercube slice, each with its own readouts under the world. */
const MODELS = ["life", "flocking", "planet", "life-cubic", "life-hypercubic"] as const;
/** The least share of the window's width the world is drawn across on a phone, as a fraction: a world a little over half of the width leaves margins that waste the screen. */
const WORLD_MIN_SHARE = 0.6;
/** Pixels of rounding the layout may differ by, as engines place a box on a fraction of a pixel. */
const ROUNDING_PX = 1;
/** Opening a model page on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;

/**
 * Opens a model on a phone and waits until its world has drawn a frame.
 * @param page - The page.
 * @param model - The model's id.
 * @param window - The window's size.
 */
async function openOnPhone(
  page: Page,
  model: string,
  window: (typeof PHONES)[number],
): Promise<void> {
  await page.setViewportSize(window);
  await page.goto(`/#/model/${model}`);
  await expect(page.locator('[data-world-ready="true"]')).toBeAttached({ timeout: OPEN_MS });
  await expect(page.getByRole("tab", { name: "Params" })).toBeVisible({ timeout: OPEN_MS });
}

for (const window of PHONES) {
  for (const model of MODELS) {
    test(`no readout of the ${model} world is cut off by the model's tab strip at ${String(window.width)}x${String(window.height)}`, async ({
      page,
    }) => {
      await openOnPhone(page, model, window);
      // Page script, as text: every box the world's pane draws, bottom edge against the top of the tab strip under it.
      const hidden: unknown = await page.evaluate(`(() => {
        const pane = document.querySelector('[aria-label="Model pane"]');
        const strip = [...document.querySelectorAll('[role="tablist"]')].find((list) => list.textContent.includes("Params"));
        const floor = strip.getBoundingClientRect().top + ${String(ROUNDING_PX)};
        const out = [];
        for (const element of pane.querySelectorAll("*")) {
          const box = element.getBoundingClientRect();
          // Text for assistive technology alone is clipped to a pixel on purpose, and a box with no size draws nothing.
          if (box.width <= 1 || box.height <= 1) continue;
          if (box.bottom > floor) {
            out.push((element.getAttribute("aria-label") ?? element.getAttribute("data-testid") ?? element.tagName.toLowerCase()) + " ends " + Math.round(box.bottom - floor) + " px under the tab strip's top");
          }
        }
        return out;
      })()`);
      expect(hidden).toEqual([]);
    });

    test(`the ${model} world is drawn across most of the window's width at ${String(window.width)}x${String(window.height)}`, async ({
      page,
    }) => {
      await openOnPhone(page, model, window);
      const world = await page
        .getByRole("region", { name: "Model pane" })
        .locator("canvas")
        .first()
        .boundingBox();
      if (world === null) {
        throw new Error("the world is not laid out");
      }
      expect(world.width).toBeGreaterThanOrEqual(window.width * WORLD_MIN_SHARE);
    });
  }
}
