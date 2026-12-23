import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";
import { storeLayout } from "./support/dock.ts";
import { test } from "./support/stall-diagnostics.ts";
import { pageTo, showOnly, viewFrame } from "./support/views.ts";

/** Opening the model page and rebuilding the world from a printed program on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;
/** A window wide enough for the editor beside the world. */
const WIDE = { height: 1080, width: 1920 };
const DIGEST = /^[0-9a-f]{16}$/u;
/** The salt of the first tier's setup as the TypeScript prints it, and the edit's, which seeds the tier differently, so the digest says when the edited document runs. */
const SALT = { from: "0x48520001", to: "0x48520002" };
/** The segment the edited world is asked to simulate, far from the one it opens at. */
const CHOSEN_SEGMENT = 1234;

/**
 * How many bodies or cells the stage has drawn.
 * @param page - The model's page.
 * @returns The count, once a frame is drawn.
 */
async function drawnCells(page: Page): Promise<number> {
  const canvas = page.getByTestId("world-canvas");
  await expect(canvas).toHaveAttribute("data-frames", /^[1-9]\d*$/u, { timeout: OPEN_MS });

  return Number(await canvas.getAttribute("data-cells"));
}

/**
 * Picks a view mode in the side panel.
 * @param page - The model's page.
 * @param mode - The mode's label.
 */
async function pickMode(page: Page, mode: "Orbital" | "Slice" | "Topopolis"): Promise<void> {
  await page
    .getByRole("radiogroup", { name: "View mode" })
    .getByText(mode, { exact: true })
    .click();
}

// The view mode and the segment controls are in the side panel's Layers tab.
test.beforeEach(async ({ page }) => {
  await storeLayout(page, { active: { left: "layers" } });
  await page.setViewportSize(WIDE);
});

test("Heaven's River keeps its bodies and its segments in view once its source is edited, and simulates a chosen segment", async ({
  page,
}) => {
  await page.goto("/#/model/heavens-river");
  const digest = page.getByRole("status", { name: "Snapshot digest" });
  await expect(digest).toHaveText(DIGEST, { timeout: OPEN_MS });
  const registered = (await digest.textContent()) ?? "";
  await expect.poll(async () => drawnCells(page), { timeout: OPEN_MS }).toBeGreaterThan(0);
  const bodies = await drawnCells(page);

  await showOnly(page, "TypeScript");
  await pageTo(page, "TypeScript", `.setup(${SALT.from}`);
  // A double click selects the whole number, which is then typed over.
  await viewFrame(page, "TypeScript")
    .locator(".cm-line")
    .filter({ hasText: `.setup(${SALT.from}` })
    .locator("span", { hasText: new RegExp(`^${SALT.from}$`, "u") })
    .dblclick();
  await page.keyboard.insertText(SALT.to);
  await expect(digest).not.toHaveText(registered, { timeout: OPEN_MS });
  await expect(digest).toHaveText(DIGEST, { timeout: OPEN_MS });
  await expect.poll(async () => drawnCells(page), { timeout: OPEN_MS }).toBe(bodies);

  await pickMode(page, "Topopolis");
  const navigator = page.getByRole("region", { name: /^Topopolis segment/u });
  await expect(navigator).toBeVisible();
  await expect.poll(async () => drawnCells(page), { timeout: OPEN_MS }).toBeGreaterThan(bodies);
  await navigator.getByRole("textbox", { name: "Segment" }).fill(String(CHOSEN_SEGMENT));
  const simulate = navigator.getByRole("button", { name: "Simulate this segment" });
  await expect(simulate).toBeEnabled();
  await simulate.click();
  await expect(navigator.getByText("Simulated", { exact: true })).toBeVisible({ timeout: OPEN_MS });
  await expect(simulate).toBeDisabled();

  // A cell of the ring has more values than fit on a line, and the mark beside them keeps its shape.
  await pickMode(page, "Slice");
  await page.getByRole("img", { name: / at tick \d+$/u }).click();
  const readout = page.getByTestId("inspector-readout");
  await expect(readout).toContainText(/^Cell \d+ at \(/u);
  const mark = await readout.locator("svg").boundingBox();
  expect(mark?.width ?? 0).toBeCloseTo(mark?.height ?? Number.NaN, 0);
});
