import { expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { storeLayout } from "./support/dock.ts";
import { hoverUntilShown } from "./support/hover.ts";
import { test } from "./support/stall-diagnostics.ts";
import { viewFrame } from "./support/views.ts";
import type { View } from "./support/views.ts";

/** The size of a window, in pixels. */
interface WindowSize {
  readonly height: number;
  readonly width: number;
}
/** The windows a first visit gives the source room for the blocks and a code view in: at once, by widening it into the world, or by hiding the side panel. */
const WINDOWS = [
  { height: 1080, width: 1920 },
  { height: 900, width: 1440 },
  { height: 820, width: 1180 },
  { height: 768, width: 1024 },
] as const;
/** A common small laptop, whose source beside the world has no room for two views whatever gives way. */
const LAPTOP = { height: 800, width: 1280 } as const;
const PHONE = { height: 812, width: 375 } as const;
/** Opening the model page and drawing its source on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;
/** The two code views. */
const CODE_VIEWS: readonly View[] = ["TypeScript", "Python"];

/**
 * Opens a model with its source measured, at a window.
 * @param page - The page.
 * @param window - The window.
 * @returns The button that shows the blocks beside the code.
 */
async function open(page: Page, window: WindowSize): Promise<Locator> {
  await page.setViewportSize(window);
  await page.goto("/#/model/life");
  const editor = page.getByRole("region", { name: "Model editor" });
  await expect(editor).toHaveAttribute("data-measured", "true", { timeout: OPEN_MS });

  return editor.getByRole("button", { exact: true, name: "Split" });
}

/**
 * How many code views are drawn.
 * @param page - The page.
 * @returns The number.
 */
async function codeViews(page: Page): Promise<number> {
  const counts = await Promise.all(CODE_VIEWS.map(async (view) => viewFrame(page, view).count()));

  return counts.reduce((sum, count) => sum + count, 0);
}

for (const window of WINDOWS) {
  test(`Split shows the blocks beside the code, and one view again, at ${String(window.width)} wide`, async ({
    page,
  }) => {
    const split = await open(page, window);
    await expect(split).toBeInViewport({ ratio: 1 });
    // A wide window opens split, so the button is first pressed to leave one view.
    if ((await split.getAttribute("aria-pressed")) === "true") {
      await split.click();
    }
    await expect(split).toHaveAttribute("aria-pressed", "false");
    await split.click();
    await expect(split).toHaveAttribute("aria-pressed", "true");
    await expect(viewFrame(page, "Blocks").locator(".blocklyDraggable").first()).toBeVisible({
      timeout: OPEN_MS,
    });
    expect(await codeViews(page)).toBe(1);
    await split.click();
    await expect(page.getByRole("region", { name: "Model editor" }).locator("section")).toHaveCount(
      1,
    );
  });
}

test("Split says why it cannot be pressed where the source has no room for two views, and the source moved to the main area has", async ({
  page,
}) => {
  await storeLayout(page, { placement: { source: "right" }, rightOpen: true });
  const split = await open(page, LAPTOP);
  await expect(split).toHaveAttribute("aria-disabled", "true");
  await expect(split).toHaveAccessibleDescription(/too narrow/u);
  await hoverUntilShown(
    page,
    split,
    page.getByRole("tooltip").filter({ hasText: "Move it to the main area" }),
  );
  await page.getByRole("button", { name: "Move Source" }).click();
  await page.getByRole("menuitem", { name: "Move to the main area" }).click();
  await expect(split).toHaveAttribute("aria-disabled", "false");
});

test("a phone, which shows one view at a time, offers no Split", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.goto("/#/model/life");
  await page
    .getByRole("radiogroup", { name: "Show" })
    .getByText("Source", { exact: true })
    .click({ timeout: OPEN_MS });
  const editor = page.getByRole("region", { name: "Model editor" });
  await expect(editor).toHaveAttribute("data-measured", "true", { timeout: OPEN_MS });
  await expect(editor.getByRole("radiogroup", { name: "View shown" })).toBeVisible();
  await expect(editor.getByRole("button", { exact: true, name: "Split" })).toHaveCount(0);
});
