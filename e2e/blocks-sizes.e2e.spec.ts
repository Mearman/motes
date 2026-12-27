import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import type { Locator, Page } from "@playwright/test";
import { PANES_PX } from "../app/src/workbench/sizes.ts";
import { BLOCK_TEXT_MIN_PX } from "./support/blocks-type.ts";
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
/** How far one press of a zoom button may move the text's size, as a ratio: it must change, and not by a jump that loses the reader's place. */
const ZOOM_RATIO_MAX = 1.5;
/** How far inside a toolbox block's corner it is grabbed, and how far from the workspace's right and bottom edges it is dropped, in pixels. */
const GRAB_PX = 8;
const DROP_RIGHT_PX = 60;
const DROP_UP_PX = 40;
/** How far a block's edge may pass the workspace's, in pixels, for rounding. */
const EDGE_TOLERANCE_PX = 1;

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
    await page
      .getByRole("radiogroup", { name: "Show" })
      .getByText("Source", { exact: true })
      .click();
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
  // Enlarging the panel mounts the workspace a moment later, and its first screen shows before the rest is drawn, so this waits for a workspace that says it is whole.
  await expect(blocks.locator('[data-drawing="false"] .blocklyDraggable').first()).toBeVisible({
    timeout: OPEN_MS,
  });
  await settleColours(page);

  return blocks;
}

/** Run in the page: the workspace of the blocks view, the area the blocks are drawn and scrolled in. It is page script, so it is written as text, outside this file's types. */
const WORKSPACE = `document.querySelector('section[aria-label="Blocks"] [role="region"][aria-label="Block workspace"]')`;

/**
 * The height of the smallest block text drawn inside the workspace.
 * @param page - The page.
 * @returns The height in pixels.
 */
async function smallestText(page: Page): Promise<number> {
  return Number(
    await page.evaluate(`(() => {
      const area = ${WORKSPACE}.getBoundingClientRect();
      const heights = [...document.querySelectorAll('section[aria-label="Blocks"] .blocklyBlockCanvas .blocklyText')]
        .map((text) => text.getBoundingClientRect())
        .filter((box) => box.width > 0 && box.height > 0 && box.right > area.left && box.left < area.right && box.bottom > area.top && box.top < area.bottom)
        .map((box) => box.height);
      return Math.min(...heights);
    })()`),
  );
}

/**
 * How many blocks the workspace draws across its right edge, cut by it.
 * @param page - The page.
 * @returns The count of blocks that start inside the workspace and end past its right edge, beyond the tolerance.
 */
async function blocksCutAtRight(page: Page): Promise<number> {
  return Number(
    await page.evaluate(`(() => {
      const area = ${WORKSPACE}.getBoundingClientRect();
      return [...document.querySelectorAll('section[aria-label="Blocks"] .blocklyBlockCanvas .blocklyDraggable')].filter((block) => {
        const box = block.getBoundingClientRect();
        return box.width > 0 && box.top < area.bottom && box.bottom > area.top && box.left < area.right && box.right > area.right + ${String(EDGE_TOLERANCE_PX)};
      }).length;
    })()`),
  );
}

for (const window of WINDOWS) {
  for (const scheme of SCHEMES) {
    const where = `at ${window.name} in the ${scheme} scheme`;

    test(`the blocks' type is readable ${where}`, async ({ page }) => {
      await openBlocks(page, window, scheme);
      expect(await smallestText(page)).toBeGreaterThanOrEqual(BLOCK_TEXT_MIN_PX);
    });

    test(`no block is cut at the workspace's edge ${where} without a cue that there is more to scroll to`, async ({
      page,
    }) => {
      const blocks = await openBlocks(page, window, scheme);
      const cut = await blocksCutAtRight(page);
      if (cut > 0) {
        await expect(blocks.locator('[data-cue="right"]')).toBeVisible();
      }
    });

    test(`the zoom buttons scale the blocks both ways ${where}`, async ({ page }) => {
      const blocks = await openBlocks(page, window, scheme);
      const before = await smallestText(page);
      await blocks.getByRole("button", { name: "Zoom in" }).click();
      const larger = await smallestText(page);
      expect(larger).toBeGreaterThan(before);
      expect(larger / before).toBeLessThanOrEqual(ZOOM_RATIO_MAX);
      await blocks.getByRole("button", { name: "Zoom out" }).click();
      await blocks.getByRole("button", { name: "Zoom out" }).click();
      expect(await smallestText(page)).toBeLessThan(before);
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
      // A phone starts with the workspace alone, and its categories a button away.
      const categories = blocks.getByRole("button", { name: "Toolbox" });
      if ((await categories.getAttribute("aria-pressed")) !== "true") {
        await categories.click();
      }
      await blocks.locator(".blocklyToolboxCategory, .blocklyTreeRow").first().click();
      const flyout = page.locator(".blocklyFlyout .blocklyDraggable").first();
      await expect(flyout).toBeVisible({ timeout: OPEN_MS });
      const from = await flyout.boundingBox();
      const area = await blocks
        .getByRole("region", { exact: true, name: "Block workspace" })
        .boundingBox();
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
