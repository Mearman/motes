import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import type { Page } from "@playwright/test";

/** Phones, from the narrowest the app is laid out for, where the source's header wraps onto more rows. */
const PHONES = [
  { height: 568, width: 320 },
  { height: 640, width: 360 },
  { height: 667, width: 375 },
] as const;
/** A window with panes, too low for the blocks in a panel docked at the side, which cannot be enlarged. */
const LOW = { height: 360, width: 1440 } as const;
const VIEWS = ["Blocks", "TypeScript", "Python"] as const;
/** Opening a model and its editor on a loaded machine; this only guards against a hang. */
const OPEN_MS = 90_000;

/**
 * Opens a model and the editor of its source.
 * @param page - The page, at a phone's size.
 */
async function openSource(page: Page): Promise<void> {
  await page.goto("/#/model/life");
  await expect(page.locator('[data-world-ready="true"]')).toBeAttached({ timeout: OPEN_MS });
  await page.getByRole("radiogroup", { name: "Show" }).getByText("Source", { exact: true }).click();
  await expect(page.getByRole("region", { name: "Model editor" })).toHaveAttribute(
    "data-measured",
    "true",
    { timeout: OPEN_MS },
  );
}

for (const size of PHONES) {
  test(`every view chosen is shown at ${String(size.width)}x${String(size.height)}`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await openSource(page);
    const editor = page.getByRole("region", { name: "Model editor" });
    // The blocks last, so they are chosen over a view already shown.
    await [...VIEWS].reverse().reduce<Promise<void>>(async (previous, view) => {
      await previous;
      await editor.getByRole("radiogroup", { name: "View shown" }).getByText(view).click();
      await expect(editor.getByRole("region", { exact: true, name: view })).toBeVisible({
        timeout: OPEN_MS,
      });
    }, Promise.resolve());
    await expect(page.getByRole("region", { name: "Block workspace" })).toHaveAttribute(
      "data-drawing",
      "false",
      { timeout: OPEN_MS },
    );
  });
}

test("a view that cannot be shown in a low window is said, with no button where nothing can make room", async ({
  page,
}) => {
  await page.setViewportSize(LOW);
  await page.goto("/#/model/life");
  await expect(page.locator('[data-world-ready="true"]')).toBeAttached({ timeout: OPEN_MS });
  const editor = page.getByRole("region", { name: "Model editor" });
  if (!(await editor.isVisible())) {
    await page.getByRole("button", { exact: true, name: "Source" }).click();
  }
  await expect(editor).toHaveAttribute("data-measured", "true", { timeout: OPEN_MS });
  await expect(editor.getByRole("region", { exact: true, name: "Blocks" })).toHaveCount(0);
  await expect(page.getByText("The blocks need a taller window.")).toBeVisible();
});
