import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import type { Page } from "@playwright/test";
import { storeLayout } from "./support/dock.ts";

/** How long a model may take to build and draw its first frame: this only guards against a hang. */
const DRAW_MS = 60_000;
const DESKTOP = { height: 900, width: 1440 } as const;
const TABLET = { height: 768, width: 1024 } as const;
const PHONE = { height: 812, width: 375 } as const;
/** The least share of a phone's height the model's tabs keep under the world, so the first parameters are on screen, not behind a strip of the filter field. */
const TABS_MIN_SHARE = 0.25;
/** The most unused space, in pixels, the stage may leave between its parts and its edges: its own padding and a rounding pixel. */
const STAGE_SLACK_PX = 32;
/** Models whose world is drawn in 3D or 4D, or as a globe, and one drawn as a slice. */
const WORLD_MODELS = ["life-cubic", "life-hypercubic", "planet", "flocking"] as const;

/**
 * The model's run controls, which must be in view whatever the main area shows.
 * @param page - The model's page.
 * @returns The toolbar's box and the box of the switch beside which it sits.
 */
async function controlsAboveSwitch(page: Page): Promise<{ readonly gap: number }> {
  const controls = page.getByRole("toolbar", { name: "Run controls" });
  await expect(controls.getByRole("button", { name: "Play" })).toBeVisible({ timeout: DRAW_MS });
  const switcher = page.getByRole("radiogroup", { name: "Show", exact: true });
  const controlsBox = await controls.boundingBox();
  const switchBox = await switcher.boundingBox();
  if (controlsBox === null || switchBox === null) {
    throw new Error("the run controls or the switch are not laid out");
  }

  return { gap: switchBox.y - (controlsBox.y + controlsBox.height) };
}

test("the run controls stay above the main area's tabs while the source is docked there and shown", async ({
  page,
}) => {
  await page.setViewportSize(DESKTOP);
  await storeLayout(page, { active: { main: "source" }, placement: { source: "main" } });
  await page.goto("/#/model/flocking");
  await expect(page.getByRole("region", { name: "Source pane" })).toBeVisible({ timeout: DRAW_MS });
  const { gap } = await controlsAboveSwitch(page);
  expect(gap, "the toolbar ends above the World and Source tabs").toBeGreaterThanOrEqual(0);
  await page
    .getByRole("toolbar", { name: "Run controls" })
    .getByRole("button", { name: "Play" })
    .click();
  await expect(page.getByTestId("metrics")).toContainText(/Tick [1-9]/u, { timeout: DRAW_MS });
});

test("the run controls stay above the World and Source switch on a phone, on either side of it", async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  await page.goto("/#/model/flocking");
  await expect(page.getByRole("img", { name: / at tick \d+$/u })).toBeVisible({ timeout: DRAW_MS });
  await page.getByRole("radiogroup", { name: "Show", exact: true }).getByText("Source").click();
  const { gap } = await controlsAboveSwitch(page);
  expect(gap, "the toolbar ends above the World and Source switch").toBeGreaterThanOrEqual(0);
  await expect(
    page.getByRole("toolbar", { name: "Run controls" }).getByRole("slider", { name: "Speed" }),
  ).toBeVisible();
});

test("the parameters have room on a phone, and the first parameter is one scroll of the model's column away under its tabs", async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  await page.goto("/#/model/flocking");
  const slider = page.getByRole("slider", { name: "alignment" });
  await expect(slider).toBeVisible({ timeout: DRAW_MS });
  const panel = page.getByRole("tabpanel", { name: "Params" });
  const box = await panel.boundingBox();
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(PHONE.height * TABS_MIN_SHARE);
  // The world is drawn across the screen and the model's column scrolls as a whole, so the first parameter is reached by scrolling it into view.
  await slider.scrollIntoViewIfNeeded();
  const sliderBox = await slider.boundingBox();
  expect((sliderBox?.y ?? Number.POSITIVE_INFINITY) + (sliderBox?.height ?? 0)).toBeLessThanOrEqual(
    PHONE.height,
  );
});

test("the parameters are drawn on a phone after the window narrows from a tablet's width", async ({
  page,
}) => {
  await page.setViewportSize(TABLET);
  await page.goto("/#/model/flocking");
  await expect(page.getByRole("slider", { name: "alignment" })).toBeVisible({ timeout: DRAW_MS });
  await page.setViewportSize(PHONE);
  await expect(page.getByRole("tab", { name: "Params" })).toBeVisible();
  await expect(page.getByRole("slider", { name: "alignment" })).toBeVisible();
  await page.setViewportSize(TABLET);
  await expect(page.getByRole("slider", { name: "alignment" })).toBeVisible();
});

test("resetting the layout on a model's page keeps the model's parameters in the side panel", async ({
  page,
}) => {
  await page.setViewportSize(DESKTOP);
  await page.goto("/#/model/flocking");
  const model = page.getByRole("button", { name: "Model", exact: true });
  await expect(model).toHaveAttribute("aria-pressed", "true", { timeout: DRAW_MS });
  await page.getByRole("button", { name: "Search commands and models" }).click();
  const search = page.getByRole("textbox", { name: "Search commands and models" });
  await search.fill("Reset the layout");
  await page.keyboard.press("Enter");
  await expect(search).toBeHidden();
  await expect(model).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "Models", exact: true })).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  await expect(page.getByRole("slider", { name: "alignment" })).toBeVisible();
});

for (const id of WORLD_MODELS) {
  test(`the ${id} stage leaves no unused band above its world or below its readouts at 1440x900`, async ({
    page,
  }) => {
    await page.setViewportSize(DESKTOP);
    await page.goto(`/#/model/${id}`);
    const pane = page.getByRole("region", { name: "Model pane" });
    const world = pane.locator("canvas").first();
    await expect(world).toBeVisible({ timeout: DRAW_MS });
    // A tick makes the plot's series exist, which is what the stage's spare height is for.
    await page
      .getByRole("toolbar", { name: "Run controls" })
      .getByRole("button", { name: "Step" })
      .click();
    await expect(page.getByTestId("metrics")).toContainText(/Tick [1-9]/u);
    // Page script, as text: the stage's own parts are measured against the pane and the world.
    const spare = await page.evaluate<{ above: number; below: number }>(`(() => {
      const pane = document.querySelector('[aria-label="Model pane"]');
      const paneBox = pane.getBoundingClientRect();
      const fallback = pane.querySelector('[data-testid="world-fallback"]');
      const above = Math.max(paneBox.top, fallback === null ? 0 : fallback.getBoundingClientRect().bottom);
      const world = pane.querySelector("canvas").getBoundingClientRect();
      const metrics = pane.querySelector('[data-testid="metrics"]').closest("div").getBoundingClientRect();
      const plot = pane.querySelector("figure");
      const last = Math.max(metrics.bottom, plot === null ? 0 : plot.getBoundingClientRect().bottom, world.bottom);
      return { above: world.top - above, below: paneBox.bottom - last };
    })()`);
    expect(spare.above, "between the pane's top and the world").toBeLessThanOrEqual(STAGE_SLACK_PX);
    expect(spare.below, "between the readouts and the pane's foot").toBeLessThanOrEqual(
      STAGE_SLACK_PX,
    );
  });
}

test("the bottom panel open at a tablet's width is not carried onto a phone as a drawer, and opens there as the events", async ({
  page,
}) => {
  await page.setViewportSize(TABLET);
  await storeLayout(page, { bottomOpen: true });
  await page.goto("/#/model/flocking");
  await expect(page.getByRole("region", { name: "Bottom panel" })).toBeVisible({
    timeout: DRAW_MS,
  });
  await page.setViewportSize(PHONE);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("button", { name: "Show the bottom panel" }).click();
  await expect(page.getByRole("dialog", { name: "Events" })).toBeVisible();
});
