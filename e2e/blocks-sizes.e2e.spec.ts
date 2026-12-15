import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { PANES_PX } from "../app/src/workbench/sizes.ts";
import { settleColours } from "./support/settle.ts";

const SCHEMES = ["light", "dark"] as const;
/** The windows the blocks are driven at: a wide desktop, a small laptop and a phone. */
const WINDOWS = [
  { height: 900, name: "1440x900", width: 1440 },
  { height: 768, name: "1024x768", width: 1024 },
  { height: 812, name: "375x812", width: 375 },
] as const;
type Window = (typeof WINDOWS)[number];
const MODEL = "flocking";
/** Opening the model page and drawing the blocks on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;
/** The least height of a block's text as drawn, in pixels: below it the type is too small to read comfortably. */
const TEXT_MIN_PX = 11;
/** How far one press of a zoom button may move the text's size, as a ratio: it must change, and not by a jump that loses the reader's place. */
const ZOOM_RATIO_MAX = 1.5;
/** How far inside a toolbox block's corner it is grabbed, and how far from the workspace's right and bottom edges it is dropped, in pixels. */
const GRAB_PX = 8;
const DROP_RIGHT_PX = 60;
const DROP_UP_PX = 40;
/** How far a block's edge may pass the workspace's, in pixels, for rounding. */
const EDGE_TOLERANCE_PX = 1;
/** The narrowest window whose source pane has the room for the widest first statement. */
const DESKTOP_MIN_PX = 1024;

/**
 * Opens a model's blocks in a window and scheme, on the page that shows the source: the Source view of a window too narrow for the workbench's panes, otherwise the editor the workbench docks.
 * @param page - The page.
 * @param window - The window.
 * @param scheme - The colour scheme.
 * @returns The frame of the blocks view.
 */
async function openBlocks(
  page: Page,
  window: Window,
  scheme: (typeof SCHEMES)[number],
): Promise<Locator> {
  await page.emulateMedia({ colorScheme: scheme });
  await page.setViewportSize(window);
  await page.goto(`/#/model/${MODEL}`);
  if (window.width < PANES_PX) {
    await page.getByRole("radiogroup", { name: "Show" }).getByText("Source", { exact: true }).click();
  }
  const editor = page.getByRole("region", { name: "Model editor" });
  await expect(editor).toHaveAttribute("data-measured", "true", { timeout: OPEN_MS });
  const blocks = editor.locator('section[aria-label="Blocks"]');
  const enlarge = editor.getByRole("button", { name: "Enlarge the panel for the blocks" });
  await expect(blocks.locator(".blocklyDraggable").first().or(enlarge)).toBeVisible({
    timeout: OPEN_MS,
  });
  if (await enlarge.isVisible()) {
    await enlarge.click();
  }
  await expect(blocks.locator(".blocklyDraggable").first()).toBeVisible({ timeout: OPEN_MS });
  await settleColours(page);

  return blocks;
}

/**
 * The height of the smallest block text drawn inside the workspace.
 * @param blocks - The blocks view.
 * @returns The height in pixels.
 */
async function smallestText(blocks: Locator): Promise<number> {
  return blocks.evaluate((view) => {
    const area = view
      .querySelector('[role="region"][aria-label="Blocks"]')
      ?.getBoundingClientRect();
    const heights = [...view.querySelectorAll(".blocklyBlockCanvas .blocklyText")]
      .map((text) => text.getBoundingClientRect())
      .filter(
        (box) =>
          area !== undefined &&
          box.width > 0 &&
          box.height > 0 &&
          box.right > area.left &&
          box.left < area.right &&
          box.bottom > area.top &&
          box.top < area.bottom,
      )
      .map((box) => box.height);

    return Math.min(...heights);
  });
}

/**
 * How many blocks the workspace draws across its right edge, cut by it.
 * @param blocks - The blocks view.
 * @param tolerance - How far a block may pass the edge.
 * @returns The count of blocks that start inside the workspace and end past its right edge.
 */
async function blocksCutAtRight(blocks: Locator, tolerance: number): Promise<number> {
  return blocks.evaluate((view, allowed) => {
    const area = view
      .querySelector('[role="region"][aria-label="Blocks"]')
      ?.getBoundingClientRect();
    if (area === undefined) {
      return -1;
    }

    return [...view.querySelectorAll(".blocklyBlockCanvas .blocklyDraggable")].filter((block) => {
      const box = block.getBoundingClientRect();

      return (
        box.width > 0 &&
        box.top < area.bottom &&
        box.bottom > area.top &&
        box.left < area.right &&
        box.right > area.right + allowed
      );
    }).length;
  }, tolerance);
}

for (const window of WINDOWS) {
  for (const scheme of SCHEMES) {
    const where = `at ${window.name} in the ${scheme} scheme`;

    test(`the blocks' type is readable ${where}`, async ({ page }) => {
      const blocks = await openBlocks(page, window, scheme);
      expect(await smallestText(blocks)).toBeGreaterThanOrEqual(TEXT_MIN_PX);
    });

    test(`no block is cut at the workspace's edge ${where} without a cue that there is more to scroll to`, async ({
      page,
    }) => {
      const blocks = await openBlocks(page, window, scheme);
      const cut = await blocksCutAtRight(blocks, EDGE_TOLERANCE_PX);
      if (cut > 0) {
        await expect(blocks.locator('[data-cue="right"]')).toBeVisible();
      }
      // The widest first statement fits a desktop's source pane at a readable scale.
      if (window.width >= DESKTOP_MIN_PX) {
        expect(cut).toBe(0);
      }
    });

    test(`the zoom buttons scale the blocks both ways ${where}`, async ({ page }) => {
      const blocks = await openBlocks(page, window, scheme);
      const before = await smallestText(blocks);
      await blocks.getByRole("button", { name: "Zoom in" }).click();
      const larger = await smallestText(blocks);
      expect(larger).toBeGreaterThan(before);
      expect(larger / before).toBeLessThanOrEqual(ZOOM_RATIO_MAX);
      await blocks.getByRole("button", { name: "Zoom out" }).click();
      await blocks.getByRole("button", { name: "Zoom out" }).click();
      expect(await smallestText(blocks)).toBeLessThan(before);
    });

    test(`a block dragged from the toolbox lands in the workspace, and undo and redo take it away and bring it back ${where}`, async ({
      page,
    }) => {
      const blocks = await openBlocks(page, window, scheme);
      const count = async (): Promise<number> =>
        blocks
          .locator(".blocklySvg > .blocklyWorkspace > .blocklyBlockCanvas .blocklyDraggable")
          .count();
      const before = await count();
      await blocks.locator(".blocklyToolboxCategory, .blocklyTreeRow").first().click();
      const flyout = page.locator(".blocklyFlyout .blocklyDraggable").first();
      await expect(flyout).toBeVisible({ timeout: OPEN_MS });
      const from = await flyout.boundingBox();
      const area = await blocks.getByRole("region", { exact: true, name: "Blocks" }).boundingBox();
      if (from === null || area === null) {
        throw new Error("the toolbox block or the workspace is not laid out");
      }
      await page.mouse.move(from.x + GRAB_PX, from.y + GRAB_PX);
      await page.mouse.down();
      await page.mouse.move(
        area.x + area.width - DROP_RIGHT_PX,
        area.y + area.height - DROP_UP_PX,
        { steps: 12 },
      );
      await page.mouse.up();
      await expect.poll(count).toBeGreaterThan(before);
      const after = await count();
      await blocks.getByRole("button", { name: "Undo" }).click();
      await expect.poll(count).toBe(before);
      await blocks.getByRole("button", { name: "Redo" }).click();
      await expect.poll(count).toBe(after);
    });

    test(`find marks a match and closes with Escape ${where}`, async ({ page }) => {
      const blocks = await openBlocks(page, window, scheme);
      await blocks.getByRole("button", { name: "Find" }).click();
      const search = page.locator(".blockly-ws-search input").first();
      await expect(search).toBeVisible();
      await search.fill("salt");
      await expect(
        blocks.locator(".blockly-ws-search-current, .blockly-ws-search-highlight").first(),
      ).toBeAttached();
      await page.keyboard.press("Escape");
      await expect(search).toBeHidden();
    });
  }
}
