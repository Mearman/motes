import { expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import { VIEWS, viewFrame } from "./support/views.ts";
import type { View } from "./support/views.ts";
import { STORAGE_KEY, serialise } from "../app/src/workbench/dock-layout.ts";
import { SOURCE_TWO_VIEWS_PX } from "../app/src/workbench/sizes.ts";

/** Opening the model page loads Blockly, the parsers and the engine on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;
const DESKTOP = { height: 900, width: 1440 };
const FULL_HD = { height: 1080, width: 1920 };
const QHD = { height: 1440, width: 2560 };

/**
 * Opens a block model's page and waits until its editor has measured itself and drawn the views it shows.
 * @param page - The page.
 * @returns The editor.
 */
async function openEditor(page: Page): Promise<Locator> {
  await page.goto("/#/model/life");
  const editor = page.getByRole("region", { name: "Model editor" });
  await expect(editor).toHaveAttribute("data-measured", "true", { timeout: OPEN_MS });

  return editor;
}

/**
 * Expects the editor to show exactly some views, each drawn.
 * @param page - The model's page.
 * @param shown - The views it shows.
 */
async function expectViews(page: Page, shown: readonly View[]): Promise<void> {
  await Promise.all(
    VIEWS.map(async (view) => {
      await (shown.includes(view)
        ? expect(viewFrame(page, view)).toBeVisible({ timeout: OPEN_MS })
        : expect(viewFrame(page, view)).toHaveCount(0));
    }),
  );
}

/**
 * The toggle of a view.
 * @param editor - The model's editor.
 * @param view - The view.
 * @returns Its toggle.
 */
function toggle(editor: Readonly<Locator>, view: View): Locator {
  return editor
    .getByRole("group", { name: "Views" })
    .getByRole("button", { exact: true, name: view });
}

test("a first visit at 2560x1440 shows the blocks, the TypeScript and the Python side by side", async ({
  page,
}) => {
  await page.setViewportSize(QHD);
  await openEditor(page);
  await expectViews(page, VIEWS);
});

test("turning on Python at 1920x1080 turns no view off: it asks, and hiding the side panel makes room for all three", async ({
  page,
}) => {
  await page.setViewportSize(FULL_HD);
  const editor = await openEditor(page);
  await expectViews(page, ["Blocks", "TypeScript"]);
  await toggle(editor, "Python").click();
  const choice = page.getByRole("dialog", { name: "Show Python" });
  await expect(choice).toBeVisible();
  await expect(choice).toContainText("too narrow");
  // Nothing has changed until a choice is made.
  await expectViews(page, ["Blocks", "TypeScript"]);
  await choice.getByRole("button", { name: "Hide the side panel to make room" }).click();
  await expect(choice).toBeHidden();
  await expectViews(page, VIEWS);
});

test("turning on Python at 1920x1080 can show it in place of a view, as chosen", async ({
  page,
}) => {
  await page.setViewportSize(FULL_HD);
  const editor = await openEditor(page);
  await toggle(editor, "Python").click();
  const choice = page.getByRole("dialog", { name: "Show Python" });
  await choice.getByRole("button", { name: "Show Python in place of TypeScript" }).click();
  await expect(choice).toBeHidden();
  await expectViews(page, ["Blocks", "Python"]);
});

test("turning on Python at 1920x1080 and cancelling leaves the views as they were", async ({
  page,
}) => {
  await page.setViewportSize(FULL_HD);
  const editor = await openEditor(page);
  await toggle(editor, "Python").click();
  const choice = page.getByRole("dialog", { name: "Show Python" });
  await expect(choice).toBeVisible();
  // The dialog takes the key from inside it: its focus trap moves focus in a moment after it opens, so a key pressed before that goes to the page, and a loaded machine had it pass the dialog by.
  await expect(choice.getByRole("button").first()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(choice).toBeHidden();
  await expectViews(page, ["Blocks", "TypeScript"]);
  await expect(toggle(editor, "Python")).toHaveAttribute("aria-pressed", "false");
});

test("turning on Python at 2560x1440 beside a narrower source widens the source to show all three, and it stays so", async ({
  page,
}) => {
  await page.setViewportSize(QHD);
  // The source as a returning visitor left it, written once before the page loads it: the width the source is widened to is then what the next visit reads.
  await page.goto("/");
  await page.evaluate(
    `window.localStorage.setItem(${JSON.stringify(STORAGE_KEY)}, ${JSON.stringify(
      serialise({ sizes: { right: SOURCE_TWO_VIEWS_PX }, version: 1 }),
    )})`,
  );
  await page.reload();
  const editor = await openEditor(page);
  await expectViews(page, ["Blocks", "TypeScript"]);
  await toggle(editor, "Python").click();
  await expect(page.getByRole("dialog", { name: "Show Python" })).toHaveCount(0);
  await expectViews(page, VIEWS);
  const right = await page.getByRole("region", { name: "Right panel" }).boundingBox();
  expect(right?.width).toBeGreaterThan(SOURCE_TWO_VIEWS_PX);

  await page.reload();
  await openEditor(page);
  await expectViews(page, VIEWS);
});

test("at 1440x900 the source shows one view at a time, picked from a single choice", async ({
  page,
}) => {
  await page.setViewportSize(DESKTOP);
  const editor = await openEditor(page);
  const views = editor.getByRole("radiogroup", { name: "View shown" });
  await expect(views).toBeVisible();
  await expectViews(page, ["Blocks"]);
  await views.getByText("Python", { exact: true }).click();
  await expectViews(page, ["Python"]);
});
