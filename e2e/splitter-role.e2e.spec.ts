import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import type { Locator, Page } from "@playwright/test";
import { viewControl } from "./support/views.ts";

/** A window wide enough for a first visit to a model to show the side panel, the source on the right with the blocks and a code view side by side, and the bottom panel once it is opened. */
const WINDOW = { height: 1080, width: 1920 };
/** Opening the model page on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;
/** How long a step of the tick takes to show once its key is pressed, with room for a loaded machine. */
const TICK_SETTLE_MS = 1000;

/** One divider of the model page, found by its accessible name. */
interface Divider {
  readonly name: string;
  readonly orientation: "horizontal" | "vertical";
}

/** Every divider the model page draws at {@link WINDOW}: all are separators of one kind, whatever draws them. */
const DIVIDERS: readonly Divider[] = [
  { name: "Resize the side panel", orientation: "vertical" },
  { name: "Resize the right panel", orientation: "vertical" },
  { name: "Resize the bottom panel", orientation: "horizontal" },
  { name: "Width of the Blocks view", orientation: "vertical" },
];

/**
 * Opens the game of life with every divider drawn.
 * @param page - The page.
 */
async function open(page: Page): Promise<void> {
  await page.setViewportSize(WINDOW);
  await page.goto("/#/model/life");
  await expect(page.locator('[data-world-ready="true"]')).toBeAttached({ timeout: OPEN_MS });
  await page.getByRole("button", { exact: true, name: "Show the bottom panel" }).click();
  await expect(viewControl(page)).toBeVisible({ timeout: OPEN_MS });
}

/**
 * Reads a number from an attribute.
 * @param locator - The element.
 * @param name - The attribute.
 * @returns Its value as a number, which is `NaN` when the attribute is missing.
 */
async function numberAttribute(locator: Readonly<Locator>, name: string): Promise<number> {
  return Number(await locator.getAttribute(name));
}

for (const divider of DIVIDERS) {
  test(`the divider "${divider.name}" is a separator with a name, an orientation, its value and its limits`, async ({
    page,
  }) => {
    await open(page);
    const separator = page.getByRole("separator", { name: divider.name });

    await expect(separator).toHaveCount(1);
    await expect(separator).toHaveAttribute("aria-orientation", divider.orientation);
    const [least, now, greatest] = await Promise.all(
      ["aria-valuemin", "aria-valuenow", "aria-valuemax"].map(async (name) =>
        numberAttribute(separator, name),
      ),
    );
    expect(least).toBeLessThan(greatest ?? Number.NaN);
    expect(now).toBeGreaterThanOrEqual(least ?? Number.NaN);
    expect(now).toBeLessThanOrEqual(greatest ?? Number.NaN);
  });

  test(`the divider "${divider.name}" is one tab stop`, async ({ page }) => {
    await open(page);
    const separator = page.getByRole("separator", { name: divider.name });

    await separator.focus();
    await expect(separator).toBeFocused();
    await expect(separator).toHaveAttribute("tabindex", "0");
    await page.keyboard.press("Shift+Tab");
    await expect(separator).not.toBeFocused();
    await page.keyboard.press("Tab");
    await expect(separator).toBeFocused();
  });

  test(`the divider "${divider.name}" takes the arrow keys, Page Up, Page Down, Home and End, and leaves the tick alone`, async ({
    page,
  }) => {
    await open(page);
    const separator = page.getByRole("separator", { name: divider.name });
    const value = async (): Promise<number> => numberAttribute(separator, "aria-valuenow");
    const least = await numberAttribute(separator, "aria-valuemin");
    const greatest = await numberAttribute(separator, "aria-valuemax");
    await separator.focus();

    await page.keyboard.press("Home");
    await expect.poll(value).toBe(least);
    await page.keyboard.press("PageUp");
    await expect.poll(value).toBeGreaterThan(least);
    // Two arrows each way would step a tick on each key, as the viewer does anywhere outside a control that uses them; which way an arrow moves a divider is checked in `keyboard-steps.e2e.spec.ts`.
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("End");
    await expect.poll(value).toBe(greatest);
    await page.keyboard.press("PageDown");
    await expect.poll(value).toBeLessThan(greatest);
    // The viewer steps the tick on the arrow keys anywhere outside a control that uses them, and a separator is one. A step comes back from the runner a moment after the key, so the tick is read once that moment has passed.
    await page.waitForTimeout(TICK_SETTLE_MS);
    await expect(page.getByTestId("metrics")).toContainText("Tick 0");
  });
}

test("no divider holds a value outside its limits at any frame from the first it is drawn", async ({
  page,
}) => {
  // Page script, as text, run before the page's own: every frame, each separator whose value is not between its limits is recorded by its name. A divider drawn before its pane is measured has no limits to hold, and a key pressed then took a size from them.
  await page.addInitScript(`
    window.__outsideLimits = [];
    const look = () => {
      for (const separator of document.querySelectorAll('[role="separator"]')) {
        const [least, now, greatest] = ["aria-valuemin", "aria-valuenow", "aria-valuemax"].map(
          (name) => Number(separator.getAttribute(name)),
        );
        if (!(least <= now && now <= greatest)) {
          window.__outsideLimits.push(
            separator.getAttribute("aria-label") + ": " + least + " <= " + now + " <= " + greatest,
          );
        }
      }
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  `);
  await open(page);
  const outside = await page.evaluate("window.__outsideLimits");
  expect(outside).toEqual([]);
});
