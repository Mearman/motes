import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";

/** A phone. */
const PHONE = { height: 812, width: 375 } as const;
/** The least side of a control a finger presses, in CSS pixels: WCAG 2.2's enhanced target size (2.5.5) and Apple's guidance. */
const TOUCH_TARGET_PX = 44;
/** How far a measured side may fall short of the target for sub-pixel rounding. */
const ROUNDING_PX = 0.5;
/** Opening a model on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;
/** The icon buttons of the header, the status bar and the readouts under the world, by their accessible names. */
const ICON_BUTTONS = [
  "Open the side panel",
  "Keyboard shortcuts",
  "Show the bottom panel",
  "Use the dark colour scheme",
  "Copy a link to this page",
  "Copy digest",
] as const;

test("the header's, the status bar's and the readouts' icon buttons are touch targets of at least 44 px on a phone", async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/#/model/life");
  await expect(page.locator('[data-world-ready="true"]')).toBeAttached({ timeout: OPEN_MS });
  const small = (
    await Promise.all(
      ICON_BUTTONS.map(async (name) => {
        const button = page.getByRole("button", { exact: true, name });
        await expect(button).toBeVisible();
        const box = await button.boundingBox();
        if (box === null) {
          throw new Error(`${name} is not laid out`);
        }

        return { height: Math.round(box.height), name, width: Math.round(box.width) };
      }),
    )
  ).filter(
    (box) =>
      box.width < TOUCH_TARGET_PX - ROUNDING_PX || box.height < TOUCH_TARGET_PX - ROUNDING_PX,
  );
  expect(small).toEqual([]);
});

test("the side panel's hide button in the phone's drawer is a touch target of at least 44 px", async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  await page.goto("/#/model/life");
  await page.getByRole("button", { exact: true, name: "Open the side panel" }).click();
  await expect(page.getByRole("button", { exact: true, name: "Close the side panel" })).toBeVisible(
    {
      timeout: OPEN_MS,
    },
  );
  const hide = page.getByRole("button", { exact: true, name: "Hide the side panel" });
  await expect(hide).toBeVisible({ timeout: OPEN_MS });
  const box = await hide.boundingBox();
  expect(box?.width ?? 0).toBeGreaterThanOrEqual(TOUCH_TARGET_PX - ROUNDING_PX);
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(TOUCH_TARGET_PX - ROUNDING_PX);
});
