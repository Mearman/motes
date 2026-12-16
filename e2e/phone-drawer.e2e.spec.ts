import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";

/** A phone, where the side panel is a drawer the header's button opens. */
const PHONE = { height: 812, width: 375 } as const;
/** Opening a page on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;
/** The pages whose drawer opens, one that opens a model and one that does not. */
const PAGES = ["#/", "#/model/life"] as const;

for (const hash of PAGES) {
  test(`the header's button opens the side panel's drawer on a phone, on ${hash}`, async ({
    page,
  }) => {
    await page.setViewportSize(PHONE);
    await page.goto(`/${hash}`);
    await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible({
      timeout: OPEN_MS,
    });
    await page.getByRole("button", { exact: true, name: "Open the side panel" }).click();
    await expect(
      page.getByRole("button", { exact: true, name: "Close the side panel" }),
    ).toBeVisible();
    // The drawer slides in from the left edge: open, its left edge is the window's.
    await expect
      .poll(
        async () => (await page.getByRole("navigation", { name: "Activities" }).boundingBox())?.x,
      )
      .toBe(0);
  });
}
