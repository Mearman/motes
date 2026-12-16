import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import type { Page } from "@playwright/test";

/** The gap in pixels the scrubber's label and the tick it is at keep from its slider's thumb: the thumb at the start of the track overhangs the track, so they must clear it. */
const VALUE_GAP_PX = 4;
/** Opening a model page on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;

/** A window's size in pixels. */
interface Size {
  readonly height: number;
  readonly width: number;
}

/**
 * Opens a model's page at a window size and waits until its run controls are drawn.
 * @param page - The page.
 * @param size - The window.
 */
async function open(page: Page, size: Readonly<Size>): Promise<void> {
  await page.setViewportSize(size);
  await page.goto("/#/model/life");
  await expect(page.getByRole("slider", { name: "Tick" })).toBeVisible({ timeout: OPEN_MS });
}

test("the tick the scrubber is at keeps clear of the thumb at the start of the track on a wide window", async ({
  page,
}) => {
  await open(page, { height: 900, width: 1440 });
  const toolbar = page.getByRole("toolbar", { name: "Run controls" });
  // Page script, as text: the right edge of the value's text against the left edge of the thumb.
  const gap: unknown = await page.evaluate(`(() => {
    const bar = [...document.querySelectorAll('[role="toolbar"]')].find((each) => each.getAttribute("aria-label") === "Run controls");
    const thumb = bar.querySelector('[role="slider"][aria-label="Tick"]').getBoundingClientRect();
    const value = [...bar.querySelectorAll("span")].find((each) => each.children.length === 0 && /^[0-9,]+$/.test(each.textContent.trim()) && each.getBoundingClientRect().width > 0);
    const range = document.createRange();
    range.selectNodeContents(value);
    return thumb.left - range.getBoundingClientRect().right;
  })()`);
  await expect(toolbar).toBeVisible();
  expect(gap).toBeGreaterThanOrEqual(VALUE_GAP_PX);
});

test("the tick scrubber is labelled beside its slider on a phone", async ({ page }) => {
  await open(page, { height: 800, width: 375 });
  const toolbar = page.getByRole("toolbar", { name: "Run controls" });
  const label = toolbar.getByText("Tick", { exact: true });
  await expect(label).toBeVisible();
  const text = await label.boundingBox();
  const thumb = await toolbar.getByRole("slider", { name: "Tick" }).boundingBox();
  if (text === null || thumb === null) {
    throw new Error("the label or the thumb is not laid out");
  }
  // On the slider's row, before it, and clear of the thumb at the start of the track.
  expect(Math.abs(text.y + text.height / 2 - (thumb.y + thumb.height / 2))).toBeLessThan(
    thumb.height,
  );
  expect(thumb.x - (text.x + text.width)).toBeGreaterThanOrEqual(VALUE_GAP_PX);
});
