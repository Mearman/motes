import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import type { Page } from "@playwright/test";
import { BLOCKS_WORKSPACE_MIN_PX, BOTTOM_BLOCKS_HEIGHT } from "../app/src/workbench/sizes.ts";
import { storeLayout } from "./support/dock.ts";
import { settleColours } from "./support/settle.ts";

const SCHEMES = ["light", "dark"] as const;
/** Windows a first visit's source has the least height for the blocks in, docked beside the world or below it, and the model whose blocks are the tallest of the library's first screens. */
const WINDOWS = [
  { height: 720, width: 1280 },
  { height: 820, width: 1180 },
  { height: 768, width: 1024 },
  { height: 800, width: 1280 },
] as const;
const MODEL = "flocking";
/** Opening the model page and drawing the blocks on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;

/**
 * The height in pixels of the blocks' workspace, or undefined while the editor shows no blocks.
 * @param page - The page.
 * @returns The height of the workspace, which is the area the blocks are drawn and scrolled in.
 */
async function workspaceHeight(page: Page): Promise<number | undefined> {
  const box = await page
    .getByRole("region", { name: "Model editor" })
    .locator('section[aria-label="Blocks"]')
    .getByRole("region", { exact: true, name: "Block workspace" })
    .boundingBox({ timeout: 1000 })
    .catch(() => null);

  return box === null ? undefined : box.height;
}

for (const window of WINDOWS) {
  for (const scheme of SCHEMES) {
    test(`a first visit at ${String(window.width)}x${String(window.height)} in the ${scheme} scheme gives the blocks a usable height, or shows the code with a way to enlarge`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize(window);
      await page.goto(`/#/model/${MODEL}`);
      const editor = page.getByRole("region", { name: "Model editor" });
      await expect(editor).toHaveAttribute("data-measured", "true", { timeout: OPEN_MS });
      const enlarge = editor.getByRole("button", { name: "Enlarge the panel for the blocks" });
      await expect(
        editor.locator('section[aria-label="Blocks"] .blocklyDraggable').first().or(enlarge),
      ).toBeVisible({ timeout: OPEN_MS });
      await settleColours(page);
      if (await enlarge.isVisible()) {
        await enlarge.click();
      }
      await expect
        .poll(async () => workspaceHeight(page), { timeout: OPEN_MS })
        .toBeGreaterThanOrEqual(BLOCKS_WORKSPACE_MIN_PX);
    });
  }
}

test("a source docked on the left of a small laptop's window gives its blocks the whole of its width until the toolbox is asked for", async ({
  page,
}) => {
  await page.setViewportSize({ height: 800, width: 1280 });
  await storeLayout(page, { active: { left: "source" }, placement: { source: "left" } });
  await page.goto(`/#/model/${MODEL}`);
  const blocks = page
    .getByRole("region", { name: "Model editor" })
    .locator('section[aria-label="Blocks"]');
  await expect(blocks.locator(".blocklyDraggable").first()).toBeVisible({ timeout: OPEN_MS });
  await expect(blocks.locator(".blocklyToolbox")).toBeHidden();
  await blocks.getByRole("button", { name: "Toolbox" }).click();
  await expect(blocks.locator(".blocklyToolbox")).toBeVisible();
});

test("a bottom panel dragged below the blocks' least height shows the code and a button that gives the blocks their height back", async ({
  page,
}) => {
  await page.setViewportSize({ height: 900, width: 1280 });
  // A returning visitor whose bottom panel holds the source at the height the blocks need.
  await storeLayout(page, {
    active: { bottom: "source" },
    bottomOpen: true,
    placement: { source: "bottom" },
    sizes: { bottom: BOTTOM_BLOCKS_HEIGHT },
  });
  await page.goto(`/#/model/${MODEL}`);
  const editor = page.getByRole("region", { name: "Model editor" });
  await expect(
    editor.locator('section[aria-label="Blocks"] .blocklyDraggable').first(),
  ).toBeVisible({ timeout: OPEN_MS });
  const bottom = page.getByRole("separator", { name: "Resize the bottom panel" });
  await bottom.focus();
  await page.keyboard.press("Home");
  const enlarge = editor.getByRole("button", { name: "Enlarge the panel for the blocks" });
  await expect(enlarge).toBeVisible();
  await expect(editor.locator('section[aria-label="Blocks"]')).toHaveCount(0);
  await expect(editor.getByRole("textbox", { name: "TypeScript" })).toBeVisible();
  await enlarge.click();
  await expect(
    editor.locator('section[aria-label="Blocks"] .blocklyDraggable').first(),
  ).toBeVisible();
  // The page is still drawing the blocks when the first of them shows, and can take longer to answer than one read waits.
  await expect
    .poll(async () => workspaceHeight(page), { timeout: OPEN_MS })
    .toBeGreaterThanOrEqual(BLOCKS_WORKSPACE_MIN_PX);
});
