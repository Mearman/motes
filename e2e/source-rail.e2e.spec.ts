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
