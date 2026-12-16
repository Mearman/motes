import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import { hoverUntilShown } from "./support/hover.ts";

/** What the rail's Source item says while no model is open, in its tooltip and to assistive technology as its description. */
const REASON = "Open a model to see its source";
/** The pages that open no model. */
const PAGES = ["#/", "#/experiments", "#/nowhere"] as const;
/** Opening a page on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;

for (const hash of PAGES) {
  test(`the Source item of the rail, shown unavailable on ${hash}, says why in a tooltip and to assistive technology`, async ({
    page,
  }) => {
    await page.setViewportSize({ height: 900, width: 1440 });
    await page.goto(`/${hash}`);
    const source = page.getByRole("navigation", { name: "Activities" }).getByRole("button", {
      name: "Source",
    });
    await expect(source).toBeVisible({ timeout: OPEN_MS });
    await expect(source).toHaveAttribute("aria-disabled", "true");
    await expect(source).toHaveAccessibleDescription(REASON);
    await hoverUntilShown(page, source, page.getByRole("tooltip").filter({ hasText: REASON }));
  });
}

/** The least opacity, as a share, of the unavailable Source item: dimmed so it reads as unavailable, but legible. */
const UNAVAILABLE_OPACITY_MIN = 0.6;

/** A phone, where the rail is in the side panel's drawer, and a desktop. */
const WINDOWS = [
  { height: 900, width: 375 },
  { height: 900, width: 1440 },
] as const;
/** The width below which the rail is in a drawer the header's button opens. */
const DRAWER_PX = 768;

for (const window of WINDOWS) {
  const { width } = window;
  test(`the unavailable Source item of the rail shows why when it is pressed, without a pointer over it, at ${String(width)} wide`, async ({
    page,
  }) => {
    await page.setViewportSize(window);
    await page.goto("/#/");
    if (width < DRAWER_PX) {
      await page.getByRole("button", { exact: true, name: "Open the side panel" }).click();
      await expect(
        page.getByRole("button", { exact: true, name: "Close the side panel" }),
      ).toBeVisible({ timeout: OPEN_MS });
    }
    const source = page.getByRole("navigation", { name: "Activities" }).getByRole("button", {
      name: "Source",
    });
    await expect(source).toBeVisible({ timeout: OPEN_MS });
    const opacity = Number(
      await page.evaluate<string>(
        `getComputedStyle(document.querySelector('nav[aria-label="Activities"] button[aria-label="Source"]')).opacity`,
      ),
    );
    expect(opacity, "the item is legible while unavailable").toBeGreaterThanOrEqual(
      UNAVAILABLE_OPACITY_MIN,
    );
    // A tap or a click delivered without hovering, as a touch screen gives it.
    await source.dispatchEvent("click");
    await expect(page.getByRole("tooltip").filter({ hasText: REASON })).toBeVisible();
  });
}
