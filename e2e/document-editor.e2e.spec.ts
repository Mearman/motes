import { mkdirSync } from "node:fs";
import { join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { settleColours } from "./support/settle.ts";

const SCREENSHOTS = join(import.meta.dirname, "screenshots");
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
/** A window wide enough for the three views beside the world. */
const WIDE = { height: 1080, width: 1920 };
/** A window whose source, docked on the right of the world, fits one view only. */
const NARROW = { height: 800, width: 1280 };
/** Opening the model page loads Blockly, the parsers and the engine on a loaded machine; this only guards against a hang. */
const EDITOR_OPEN_MS = 60_000;
/** The dock menu's item for each place the source docks. */
const DOCKS = { main: "As a tab beside the world", right: "On the right of the world" } as const;
/** Text outside the dialect, appended to the TypeScript. */
const OUTSIDE = "\nwhile (true) {}\n";

/**
 * Opens the Game of Life's model page, whose block form opens in the editor of three views, with the source docked as a tab beside the world.
 * @param page - The page.
 * @returns The errors the page raises.
 */
async function openLife(page: Page, dock: "main" | "right" = "main"): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (error) => {
    errors.push(error.message);
  });
  await page.goto("/#/model/life");
  await expect(page.getByRole("region", { name: "Model editor" })).toBeVisible({
    timeout: EDITOR_OPEN_MS,
  });
  // Three views want width, so the source is docked as a tab of the main area, as the design has a block model open.
  await page.getByRole("button", { name: "Dock the source" }).click();
  await page.getByRole("menuitem", { name: DOCKS[dock] }).click();

  return errors;
}

function shot(name: string, engine: string): string {
  mkdirSync(SCREENSHOTS, { recursive: true });

  return join(SCREENSHOTS, `${engine}-document-editor-${name}.png`);
}

for (const scheme of ["light", "dark"] as const) {
  test(`shows a block model as blocks, TypeScript and Python side by side in the ${scheme} scheme, with no accessibility violations`, async ({
    page,
  }, info) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize(WIDE);
    const errors = await openLife(page);
    const editor = page.getByRole("region", { name: "Model editor" });
    const views = editor.getByRole("group", { name: "Views" });
    await expect(views.getByRole("button", { pressed: true })).toHaveText([
      "Blocks",
      "TypeScript",
      "Python",
    ]);
    await expect(editor.getByRole("textbox", { name: "TypeScript" })).toContainText(
      'model("life")',
    );
    await expect(editor.getByRole("textbox", { name: "Python" })).toContainText('model("life")');
    await expect(editor.locator('[data-id="b/rules/0"]')).toBeVisible();
    await settleColours(page);
    await page.screenshot({ path: shot(scheme, info.project.name) });
    const results = await new AxeBuilder({ page })
      .include('[aria-label="Model editor"]')
      .withTags(WCAG_TAGS)
      .analyze();
    expect(results.violations.map((violation) => `${violation.id}: ${violation.help}`)).toEqual([]);
    expect(errors).toEqual([]);
  });
}

test("refuses TypeScript outside the dialect in place, locks the other views until it is undone, and keeps the document", async ({
  page,
}) => {
  await page.setViewportSize(WIDE);
  const errors = await openLife(page);
  const editor = page.getByRole("region", { name: "Model editor" });
  const typescript = editor.getByRole("textbox", { name: "TypeScript" });
  const python = editor.getByRole("textbox", { name: "Python" });
  const printed = await python.textContent();
  await typescript.click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.insertText(OUTSIDE);
  await expect(editor.locator(".cm-lintRange-error").first()).toBeVisible();
  await expect(python).toHaveAttribute("contenteditable", "false");
  expect(await python.textContent()).toBe(printed);
  await typescript.click();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(python).toHaveAttribute("contenteditable", "true");
  await expect(editor.locator(".cm-lintRange-error")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("shows one view at a time with a switcher when only one fits", async ({ page }, info) => {
  await page.setViewportSize(NARROW);
  const errors = await openLife(page, "right");
  const editor = page.getByRole("region", { name: "Model editor" });
  const switcher = editor.getByRole("radiogroup", { name: "View shown" });
  await expect(switcher).toBeVisible();
  await expect(editor.locator("section")).toHaveCount(1);
  // The blocks are chosen last on a first visit, so they are the view kept; the switcher shows another.
  await expect(editor.locator('section[aria-label="Blocks"]')).toBeVisible();
  await switcher.getByText("Python", { exact: true }).click();
  await expect(editor.locator('section[aria-label="Python"]')).toBeVisible();
  await settleColours(page);
  await page.screenshot({ path: shot("narrow", info.project.name) });
  expect(errors).toEqual([]);
});
