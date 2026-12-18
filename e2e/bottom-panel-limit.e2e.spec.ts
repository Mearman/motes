import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";

const WINDOW = { height: 900, width: 1440 } as const;
/** Opening the model page on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;
/** The least height the world is left, in pixels, when the bottom panel is as tall as it may be: enough to read the world and reach the run controls above it. */
const WORLD_MIN_PX = 80;

test("the bottom panel at its tallest leaves the world and the run controls room", async ({
  page,
}) => {
  await page.setViewportSize(WINDOW);
  await page.goto("/#/model/life");
  await expect(page.locator('[data-world-ready="true"]')).toBeAttached({ timeout: OPEN_MS });
  await page.keyboard.press("Control+J");
  const separator = page.getByRole("separator", { name: "Resize the bottom panel" });
  await separator.focus();
  await page.keyboard.press("End");

  const world = page.locator("main canvas").first();
  await expect
    .poll(async () => (await world.boundingBox())?.height ?? 0)
    .toBeGreaterThanOrEqual(WORLD_MIN_PX);
  await expect(page.getByRole("toolbar", { name: "Run controls" })).toBeInViewport({ ratio: 1 });
});
