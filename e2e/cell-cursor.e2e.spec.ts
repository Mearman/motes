import { expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { FAILING_SIDE, failingModel } from "../test/support/failing-models.ts";
import { violations } from "./support/axe.ts";
import { codeLink } from "./support/code-links.ts";
import { settleColours } from "./support/settle.ts";
import { test } from "./support/stall-diagnostics.ts";

/** Opening the model page and building the world on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;
/** The middle of the second cell along an axis, in cells from the edge. */
const SECOND_CELL_MIDDLE = 1.5;
/** How far the cursor's middle may lie from its cell's, in pixels, for rounding. */
const ROUNDING_PX = 2;
const SCHEMES = ["light", "dark"] as const;

/**
 * The control that takes the keyboard's focus for the world's picture.
 * @param page - The page, on a model.
 * @returns The control.
 */
function picker(page: Page): Locator {
  return page.getByRole("button", { name: /^Pick a cell/u });
}

/**
 * The middle of an element.
 * @param element - The element.
 * @returns The point, in the window.
 */
async function middle(element: Readonly<Locator>): Promise<{ x: number; y: number }> {
  const box = await element.boundingBox();
  if (box === null) {
    throw new Error("the element is not laid out");
  }

  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

for (const colorScheme of SCHEMES) {
  test(`picks a cell of the world from the keyboard alone, leaving the tick where it was, in the ${colorScheme} scheme`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme });
    await page.goto(`/${await codeLink("typescript", { source: failingModel("rule"), tick: 0 })}`);
    const world = page.getByRole("img", { name: / at tick 0$/u });
    await expect(world).toBeVisible({ timeout: OPEN_MS });
    const cursor = page.getByTestId("cell-cursor");
    const readout = page.getByTestId("inspector-readout");
    await expect(cursor).toHaveCount(0);
    // The toolbar before the world holds the last control the Tab key leaves on the way to it.
    await page.getByRole("slider", { name: "Speed" }).focus();
    await expect(async () => {
      await page.keyboard.press("Tab");
      await expect(picker(page)).toBeFocused({ timeout: 100 });
    }).toPass({ timeout: OPEN_MS });
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("Enter");
    await expect(readout).toContainText("Cell 5 at (1, 1)");
    const box = await world.boundingBox();
    const drawn = await middle(cursor);
    const cell = (box?.width ?? 0) / FAILING_SIDE;
    expect(Math.abs(drawn.x - (box?.x ?? 0) - cell * SECOND_CELL_MIDDLE)).toBeLessThanOrEqual(
      ROUNDING_PX,
    );
    expect(Math.abs(drawn.y - (box?.y ?? 0) - cell * SECOND_CELL_MIDDLE)).toBeLessThanOrEqual(
      ROUNDING_PX,
    );
    await settleColours(page);
    await expect(violations(page, '[aria-label="World"]')).resolves.toEqual([]);

    // Shift goes ten cells at a time, and the edge stops it.
    await page.keyboard.press("Shift+ArrowRight");
    await page.keyboard.press("Enter");
    await expect(readout).toContainText("Cell 7 at (3, 1)");
    await expect(world).toBeVisible();

    // Away from the world the arrow keys step the model again.
    await page.keyboard.press("Shift+Tab");
    await expect(cursor).toHaveCount(0);
    await page.evaluate("document.activeElement.blur()");
    await page.keyboard.press("ArrowRight");
    await expect(page.getByRole("img", { name: / at tick 1$/u })).toBeVisible();
  });
}

test("a click picks a cell and leaves the arrow keys to the run controls, and the cursor starts where it was clicked", async ({
  page,
}) => {
  await page.goto(`/${await codeLink("typescript", { source: failingModel("rule"), tick: 0 })}`);
  const world = page.getByRole("img", { name: / at tick 0$/u });
  await expect(world).toBeVisible({ timeout: OPEN_MS });
  const box = await world.boundingBox();
  const cell = (box?.width ?? 0) / FAILING_SIDE;
  await world.click({ position: { x: cell / 2, y: cell / 2 } });
  await expect(page.getByTestId("inspector-readout")).toContainText("Cell 0 at (0, 0)");
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("img", { name: / at tick 1$/u })).toBeVisible();
  await picker(page).focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("inspector-readout")).toContainText("Cell 1 at (1, 0)");
});

test("the cursor lies on the hexagon it picks", async ({ page }) => {
  await page.goto("/#/model/hex-trails");
  const world = page.getByRole("img", { name: / at tick \d+$/u });
  await expect(world).toBeVisible({ timeout: OPEN_MS });
  await picker(page).focus();
  await page.keyboard.press("Shift+ArrowUp");
  await page.keyboard.press("Enter");
  const readout = page.getByTestId("inspector-readout");
  await expect(readout).toContainText(/Cell \d+ at/u);
  const picked = await readout.textContent();
  const at = await middle(page.getByTestId("cell-cursor"));
  await page.getByRole("button", { name: "Clear selection" }).click();
  await expect(readout).toHaveCount(0);
  await page.mouse.click(at.x, at.y);
  await expect(readout).toHaveText(picked ?? "");
});

test("picks a cell of a box from the keyboard with a crosshair, and the arrow keys alone still turn it", async ({
  page,
}) => {
  await page.goto("/#/model/life-cubic");
  const canvas = page.getByTestId("world-canvas");
  await expect(canvas).toHaveAttribute("data-frames", /^[1-9]\d*$/u, { timeout: OPEN_MS });
  await canvas.focus();
  await expect(page.getByTestId("world-crosshair")).toHaveCount(0);
  await page.keyboard.press("Shift+ArrowUp");
  const crosshair = page.getByTestId("world-crosshair");
  await expect(crosshair).toBeVisible();
  const [aimed, centre] = await Promise.all([middle(crosshair), middle(canvas)]);
  expect(aimed.y).toBeLessThan(centre.y);
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("inspector-readout")).toContainText(/Cell \d+ at/u);
  const frames = await canvas.getAttribute("data-frames");
  await page.keyboard.press("ArrowRight");
  await expect(canvas).not.toHaveAttribute("data-frames", frames ?? "");
});
