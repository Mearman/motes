import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { settleColours } from "./support/settle.ts";
import { showOnly, viewFrame } from "./support/views.ts";

/** A window wide enough for the blocks beside the world. */
const WIDE = { height: 1080, width: 1920 };
const SCHEMES = ["light", "dark"] as const;
/** Opening the model page and drawing the blocks on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;
/** The least height of a block's text as drawn, in pixels: below it the type is too small to read comfortably (the first frame scales the blocks to between 0.9 and 1). */
const TEXT_MIN_PX = 11;
/** How far one press of a zoom button may move the text's size, as a ratio: it must change, and not by a jump that loses the reader's place. */
const ZOOM_RATIO_MAX = 1.5;

/** How far inside a toolbox block's corner it is grabbed, and how far from the workspace's right and bottom edges it is dropped, in pixels. */
const GRAB_PX = 8;
const DROP_RIGHT_PX = 120;
const DROP_UP_PX = 80;

/**
 * Opens the Game of Life with the blocks the only view.
 * @param page - The page.
 * @param scheme - The colour scheme to draw in.
 */
async function openBlocks(page: Page, scheme: (typeof SCHEMES)[number]): Promise<void> {
  await page.emulateMedia({ colorScheme: scheme });
  await page.setViewportSize(WIDE);
  await page.goto("/#/model/life");
  await showOnly(page, "Blocks");
}

/**
 * The height in pixels of the smallest block text drawn in the window.
 * @param page - The page.
 * @returns The height of the shortest visible text.
 */
async function smallestText(page: Page): Promise<number> {
  return Number(
    await page.evaluate(`(() => {
      const heights = [...document.querySelectorAll('section[aria-label="Blocks"] .blocklyText')]
        .map((text) => text.getBoundingClientRect())
        .filter((box) => box.width > 0 && box.height > 0 && box.bottom > 0 && box.top < innerHeight)
        .map((box) => box.height);
      return Math.min(...heights);
    })()`),
  );
}

for (const scheme of SCHEMES) {
  test(`the blocks' text is readable at the first frame in the ${scheme} scheme`, async ({
    page,
  }) => {
    await openBlocks(page, scheme);
    await settleColours(page);
    expect(await smallestText(page)).toBeGreaterThanOrEqual(TEXT_MIN_PX);
  });
}

test("the zoom buttons scale the blocks both ways and the centre button keeps them in view", async ({
  page,
}) => {
  await openBlocks(page, "light");
  const blocks = viewFrame(page, "Blocks");
  const before = await smallestText(page);
  await blocks.getByRole("button", { name: "Zoom in" }).click();
  const larger = await smallestText(page);
  expect(larger).toBeGreaterThan(before);
  expect(larger / before).toBeLessThanOrEqual(ZOOM_RATIO_MAX);
  await blocks.getByRole("button", { name: "Zoom out" }).click();
  await blocks.getByRole("button", { name: "Zoom out" }).click();
  expect(await smallestText(page)).toBeLessThan(before);
  await blocks.getByRole("button", { name: "Centre the blocks" }).click();
  await expect(blocks.locator(".blocklyDraggable").first()).toBeInViewport();
});

test("a block dragged from the toolbox lands in the workspace and undo takes it away", async ({
  page,
}) => {
  await openBlocks(page, "light");
  const blocks = viewFrame(page, "Blocks");
  // The program's own blocks, not the toolbox's flyout, whose blocks stay in the page while it is open.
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
  // The flyout closes as the drag leaves it; the drop is in the workspace's empty lower right.
  await page.mouse.move(area.x + area.width - DROP_RIGHT_PX, area.y + area.height - DROP_UP_PX, {
    steps: 12,
  });
  await page.mouse.up();
  await expect.poll(count).toBeGreaterThan(before);
  await blocks.getByRole("button", { name: "Undo" }).click();
  await expect.poll(count).toBe(before);
});

test("find opens a search over the blocks, marks a match and closes with Escape", async ({
  page,
}) => {
  await openBlocks(page, "light");
  const blocks = viewFrame(page, "Blocks");
  await blocks.getByRole("button", { name: "Find" }).click();
  const search = page.locator(".blockly-ws-search input[type=text], .blockly-ws-search input");
  await expect(search.first()).toBeVisible();
  await search.first().fill("salt");
  await expect(
    blocks.locator(".blockly-ws-search-current, .blockly-ws-search-highlight").first(),
  ).toBeAttached();
  await page.keyboard.press("Escape");
  await expect(search.first()).toBeHidden();
});
