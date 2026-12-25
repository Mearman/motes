import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import type { Page } from "@playwright/test";
import { STAGE_COMFORT_PX, STAGE_MIN_PX } from "../app/src/workbench/sizes.ts";
import { settleColours } from "./support/settle.ts";

const SCREENSHOTS = join(import.meta.dirname, "screenshots");
const SCHEMES = ["light", "dark"] as const;
/** The windows a first visit's pane defaults were chosen from, with the views the editor shows at its first width, where the source docks, whether the panel is too short for the blocks, which show the code in their place until it is enlarged, and the least width the world keeps. */
const FIRST_VISITS = [
  {
    dock: "right",
    height: 1080,
    held: false,
    name: "1920x1080",
    views: ["Blocks", "TypeScript"],
    width: 1920,
    world: STAGE_COMFORT_PX,
  },
  {
    dock: "right",
    height: 800,
    held: false,
    name: "1280x800",
    views: ["Blocks"],
    width: 1280,
    world: STAGE_MIN_PX,
  },
  {
    dock: "bottom",
    height: 768,
    held: true,
    name: "1024x768",
    views: ["TypeScript"],
    width: 1024,
    world: STAGE_COMFORT_PX,
  },
] as const;
/** Opening the model page loads Blockly, the parsers and the engine on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;

/**
 * How far the document reaches past the window, which a fixed-viewport application never does.
 * @param page - The page.
 * @returns The overflow down and across, in pixels.
 */
async function documentOverflow(page: Page): Promise<{ across: number; down: number }> {
  const root = "document.documentElement";

  return {
    across: Number(await page.evaluate(`${root}.scrollWidth - ${root}.clientWidth`)),
    down: Number(await page.evaluate(`${root}.scrollHeight - ${root}.clientHeight`)),
  };
}

for (const visit of FIRST_VISITS) {
  for (const scheme of SCHEMES) {
    test(`a first visit at ${visit.name} in the ${scheme} scheme shows ${visit.views.join(" and ")} with the source docked ${visit.dock}, and the page does not scroll`, async ({
      page,
    }, info) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize(visit);
      await page.goto("/#/model/life");
      const editor = page.getByRole("region", { name: "Model editor" });
      await expect(editor).toBeVisible({ timeout: OPEN_MS });
      await expect(editor.locator("section")).toHaveCount(visit.views.length, {
        timeout: OPEN_MS,
      });
      await Promise.all(
        visit.views.map(async (view) =>
          expect(editor.locator(`section[aria-label="${view}"]`)).toBeVisible(),
        ),
      );
      await expect(
        visit.held
          ? editor.getByRole("button", { name: "Enlarge the panel for the blocks" })
          : editor.locator('section[aria-label="Blocks"] .blocklyDraggable').first(),
      ).toBeVisible({ timeout: OPEN_MS });
      const world = await page.getByRole("region", { name: "Model pane" }).boundingBox();
      expect(world?.width ?? 0).toBeGreaterThanOrEqual(visit.world);
      // The dock is where a first visit puts the source: beside the world on the right, or in the bottom panel below it.
      const bottom = page.getByRole("region", { name: "Bottom panel" });
      await expect(bottom).toBeVisible({ visible: visit.dock === "bottom" });
      expect(await documentOverflow(page)).toEqual({ across: 0, down: 0 });
      await settleColours(page);
      mkdirSync(SCREENSHOTS, { recursive: true });
      await page.screenshot({
        path: join(SCREENSHOTS, `${info.project.name}-pane-defaults-${visit.name}-${scheme}.png`),
      });
    });
  }
}

/** The windows a first visit docks the source on the right in, with the views it shows. */
const RIGHT_DOCKED = [
  { height: 800, name: "1280x800", width: 1280 },
  { height: 768, name: "1366x768", width: 1366 },
  { height: 1080, name: "1920x1080", width: 1920 },
] as const;
/** The width in pixels the blocks' workspace keeps on a first visit for the first statements of the library's programs to show whole at the blocks' starting scale: the programs need from about 420 to 520. It is written out here, not read from `BLOCKS_MIN_PX`, so that a change to that constant is a change to this check. */
const FIRST_STATEMENTS_PX = 420;

for (const visit of RIGHT_DOCKED) {
  test(`a first visit at ${visit.name} gives the blocks' workspace room for the first statements of a program`, async ({
    page,
  }) => {
    await page.setViewportSize(visit);
    await page.goto("/#/model/flocking");
    const editor = page.getByRole("region", { name: "Model editor" });
    const blocks = editor.locator('section[aria-label="Blocks"]');
    await expect(blocks.locator(".blocklyDraggable").first()).toBeVisible({ timeout: OPEN_MS });
    const workspace = await blocks
      .getByRole("region", { exact: true, name: "Block workspace" })
      .boundingBox();
    expect(workspace?.width ?? 0).toBeGreaterThanOrEqual(FIRST_STATEMENTS_PX);
  });
}
