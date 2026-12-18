import { expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { STORAGE_KEY } from "../app/src/workbench/dock-layout.ts";
import { test } from "./support/stall-diagnostics.ts";

/** Opening a model page draws its first frame on a loaded machine; this only guards against a hang. */
const DRAW_MS = 60_000;
/** A window wide enough that a first visit docks the source on the right, beside the world. */
const WINDOW = { height: 900, width: 1440 };
/** How far inside an edge of the main area a drop lands, in pixels: well within the band along the edge that docks a panel there. */
const EDGE_INSET_PX = 12;
/** How far the pointer moves before it reaches the drop, in pixels: past the distance a press must travel to become a drag. */
const LIFT_PX = 24;
/** How many pointer moves the drag is made of, so every engine sees it travel rather than jump. */
const STEPS = 12;

/** A point in the page, in CSS pixels. */
interface Point {
  readonly x: number;
  readonly y: number;
}

/**
 * Opens a model's page and waits until its world is drawn and the side panel shows its panels.
 * @param page - The page.
 */
async function openModel(page: Page): Promise<void> {
  await page.goto("/#/model/flocking");
  await expect(page.getByRole("img", { name: / at tick \d+$/u })).toBeVisible({ timeout: DRAW_MS });
  await expect(page.getByRole("slider", { name: "alignment" })).toBeVisible();
}

/** The dock regions of the workbench, by name. */
function dock(page: Page, name: "Bottom panel" | "Left panel" | "Right panel"): Locator {
  return page.getByRole("region", { name });
}

/**
 * The centre of an element.
 * @param locator - The element.
 * @returns Its centre.
 */
async function centreOf(locator: Readonly<Locator>): Promise<Point> {
  const box = await locator.boundingBox();
  if (box === null) {
    throw new Error(`${String(locator)} is not laid out`);
  }

  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/**
 * A point just inside one edge of the main area, halfway along it.
 * @param page - The page.
 * @param edge - The edge.
 * @returns The point.
 */
async function insideEdge(page: Page, edge: "bottom" | "left" | "right"): Promise<Point> {
  // The main area's content, inside the padding the workbench's header, side panel and status bar are drawn over.
  const box = await page.evaluate<{ x: number; y: number; width: number; height: number }>(`(() => {
    const main = document.querySelector("main");
    const box = main.getBoundingClientRect();
    const style = getComputedStyle(main);
    const left = box.left + Number.parseFloat(style.paddingLeft);
    const top = box.top + Number.parseFloat(style.paddingTop);
    return { x: left, y: top, width: box.right - Number.parseFloat(style.paddingRight) - left, height: box.bottom - Number.parseFloat(style.paddingBottom) - top };
  })()`);
  const middle = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  if (edge === "left") {
    return { ...middle, x: box.x + EDGE_INSET_PX };
  }
  if (edge === "right") {
    return { ...middle, x: box.x + box.width - EDGE_INSET_PX };
  }

  return { ...middle, y: box.y + box.height - EDGE_INSET_PX };
}

/**
 * Presses a panel's tab with the mouse and carries it to a point, leaving the button held.
 * @param page - The page.
 * @param tab - The tab.
 * @param to - Where the pointer ends.
 */
async function carry(page: Page, tab: Readonly<Locator>, to: Point): Promise<void> {
  const from = await centreOf(tab);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + LIFT_PX, from.y + LIFT_PX, { steps: STEPS });
  await page.mouse.move(to.x, to.y, { steps: STEPS });
}

/**
 * Drags a panel's tab with the mouse and drops it at a point.
 * @param page - The page.
 * @param tab - The tab.
 * @param to - Where it is dropped.
 */
async function dragTo(page: Page, tab: Readonly<Locator>, to: Point): Promise<void> {
  await carry(page, tab, to);
  await page.mouse.up();
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize(WINDOW);
});

test("drags panels' tabs with the mouse onto every dock and into another dock's tabs, and the layout is kept across a reload", async ({
  page,
}) => {
  await openModel(page);
  const left = dock(page, "Left panel");
  const right = dock(page, "Right panel");
  const bottom = dock(page, "Bottom panel");

  // To the right edge, where the source is docked: the drop target shows the dock while the tab is carried there.
  await carry(page, left.getByRole("tab", { name: "Parameters" }), await insideEdge(page, "right"));
  await expect(page.locator('[data-drop-target="right"]')).toBeVisible();
  await page.mouse.up();
  await expect(page.locator("[data-drop-target]")).toHaveCount(0);
  await expect(right.getByRole("tab", { name: "Parameters" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(left.getByRole("tab", { name: "Parameters" })).toHaveCount(0);

  // To the bottom edge, while the bottom dock is closed: it opens with the panel.
  await dragTo(page, left.getByRole("tab", { name: "Layers" }), await insideEdge(page, "bottom"));
  await expect(bottom.getByRole("tab", { name: "Layers" })).toHaveAttribute(
    "aria-selected",
    "true",
  );

  // Into the bottom dock's tabs.
  await dragTo(
    page,
    right.getByRole("tab", { name: "Source" }),
    await centreOf(bottom.getByRole("tablist")),
  );
  await expect(bottom.getByRole("tab", { name: "Source" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(right.getByRole("tab", { name: "Source" })).toHaveCount(0);

  // Onto the world, as a tab of the main area beside it.
  await dragTo(
    page,
    left.getByRole("tab", { name: "Inspector" }),
    await centreOf(page.getByRole("region", { name: "Model pane" })),
  );
  await expect(page.getByRole("radio", { name: "Inspector" })).toBeChecked();

  // To the left edge, from the bottom dock.
  await dragTo(page, bottom.getByRole("tab", { name: "Plots" }), await insideEdge(page, "left"));
  await expect(left.getByRole("tab", { name: "Plots" })).toHaveAttribute("aria-selected", "true");

  const placement = {
    inspector: "main",
    layers: "bottom",
    parameters: "right",
    plots: "left",
    source: "bottom",
  };
  expect(
    await page.evaluate<unknown>(
      `JSON.parse(window.localStorage.getItem(${JSON.stringify(STORAGE_KEY)})).placement`,
    ),
  ).toEqual(placement);

  await page.reload();
  await expect(left.getByRole("tab", { name: "Plots" })).toBeVisible({ timeout: DRAW_MS });
  await expect(right.getByRole("tab", { name: "Parameters" })).toBeVisible();
  await expect(bottom.getByRole("tab", { name: "Layers" })).toBeVisible();
  await expect(bottom.getByRole("tab", { name: "Source" })).toBeVisible();
  await expect(page.getByRole("radio", { name: "Inspector" })).toBeChecked();
});

test("a drag let go with Escape pressed, or nowhere a panel docks, leaves the panel where it was", async ({
  page,
}) => {
  await openModel(page);
  const left = dock(page, "Left panel");
  const parameters = left.getByRole("tab", { name: "Parameters" });

  await carry(page, parameters, await insideEdge(page, "right"));
  await expect(page.locator('[data-drop-target="right"]')).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("[data-drop-target]")).toHaveCount(0);
  await page.mouse.up();
  await expect(parameters).toBeVisible();

  // Over the header, which is no dock.
  await dragTo(page, parameters, await centreOf(page.getByRole("banner")));
  await expect(parameters).toBeVisible();
  await expect(dock(page, "Right panel").getByRole("tab", { name: "Parameters" })).toHaveCount(0);
});

test("a click on a panel's tab still shows it, and moves nothing", async ({ page }) => {
  await openModel(page);
  const layers = dock(page, "Left panel").getByRole("tab", { name: "Layers" });
  await layers.click();
  await expect(layers).toHaveAttribute("aria-selected", "true");
  await expect(dock(page, "Left panel").getByRole("tab", { name: "Parameters" })).toBeVisible();
});
