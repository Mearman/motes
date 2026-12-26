import { mkdirSync } from "node:fs";
import { join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { moveSource } from "./support/dock.ts";
import { settleColours } from "./support/settle.ts";
import { test } from "./support/stall-diagnostics.ts";
import { scrollToLineEnds, showOnly, showView, sidewaysOf, viewFrame } from "./support/views.ts";

const SCREENSHOTS = join(import.meta.dirname, "screenshots");
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
/** A window wide enough for the three views beside the world. */
const WIDE = { height: 1080, width: 1920 };
/** A window whose main area holds the two code views side by side, each narrower than the program's longest line. */
const TWO_CODE_VIEWS = { height: 800, width: 1280 };
/** Opening the model page loads Blockly, the parsers and the engine on a loaded machine; this only guards against a hang. */
const EDITOR_OPEN_MS = 60_000;
/** The two statements of the Game of Life's rule as both languages start them, and the block of each. */
const COUNT = { block: "b/rules/0/body/0", text: "neighbours = me.neighbours()" };
const SET = { block: "b/rules/0/body/1", text: "me.set(cell.alive" };
/** A point inside a statement's own outline, clear of the blocks and the fields it holds. */
const EDGE = { x: 6, y: 6 };
/** The same in a hat, whose cap curves up from its corner, so the point is under the curve. */
const HAT_EDGE = { x: 6, y: 40 };

/** The three views of the editor. */
interface Views {
  readonly blocks: Locator;
  readonly python: Locator;
  readonly typescript: Locator;
}

/**
 * Opens the Game of Life with its three views side by side.
 * @param page - The page.
 * @returns The views.
 */
async function openViews(page: Page): Promise<Views> {
  await page.setViewportSize(WIDE);
  await page.goto("/#/model/life");
  const editor = page.getByRole("region", { name: "Model editor" });
  await expect(editor).toBeVisible({ timeout: EDITOR_OPEN_MS });
  await moveSource(page, "main");
  const blocks = editor.locator('[data-ready="true"]');
  await expect(blocks).toBeVisible({ timeout: EDITOR_OPEN_MS });

  return {
    blocks,
    python: editor.getByRole("textbox", { name: "Python" }),
    typescript: editor.getByRole("textbox", { name: "TypeScript" }),
  };
}

function marked(code: Readonly<Locator>): Locator {
  return code.locator(".cm-linkedLine");
}

function outlined(blocks: Readonly<Locator>): Locator {
  return blocks.locator("[data-linked]");
}

/**
 * Expects one statement marked in a code view and no other line.
 * @param code - The code view.
 * @param text - How the statement starts.
 */
async function expectMarked(code: Readonly<Locator>, text: string): Promise<void> {
  await expect(marked(code)).toHaveCount(1);
  await expect(marked(code)).toContainText(text);
}

test("marks what is selected in one view of a block model in the others, from any of the three", async ({
  page,
}, info) => {
  const { blocks, python, typescript } = await openViews(page);
  await expect(marked(python)).toHaveCount(0);

  // A caret in the TypeScript, moved by the pointer and then by the keyboard.
  await typescript.locator(".cm-line").filter({ hasText: COUNT.text }).click();
  await expectMarked(python, COUNT.text);
  await expect(marked(typescript)).toHaveCount(0);
  await expect(outlined(blocks)).toHaveCount(1);
  await expect(blocks.locator(`[data-linked][data-id^="${COUNT.block}"]`)).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await expectMarked(python, SET.text);
  await expect(blocks.locator(`[data-linked][data-id^="${SET.block}"]`)).toBeVisible();
  // The outline is not a selection, so the keyboard stays with the code.
  await expect(typescript).toBeFocused();
  await settleColours(page);
  mkdirSync(SCREENSHOTS, { recursive: true });
  await page.screenshot({
    path: join(SCREENSHOTS, `${info.project.name}-view-selection-code.png`),
  });
  const results = await new AxeBuilder({ page })
    .include('[aria-label="Model editor"]')
    .withTags(WCAG_TAGS)
    .analyze();
  expect(results.violations.map((violation) => `${violation.id}: ${violation.help}`)).toEqual([]);

  // A caret in the Python.
  await python.locator(".cm-line").filter({ hasText: COUNT.text }).click();
  await expectMarked(typescript, COUNT.text);
  await expect(marked(python)).toHaveCount(0);
  await expect(blocks.locator(`[data-linked][data-id^="${COUNT.block}"]`)).toBeVisible();

  // A block, whose lines are marked in both languages and which is selected rather than outlined.
  await blocks.locator(`[data-id="${SET.block}"] > .blocklyPath`).first().click({ position: EDGE });
  await expectMarked(typescript, SET.text);
  await expectMarked(python, SET.text);
  await expect(outlined(blocks)).toHaveCount(0);

  // The whole rule, by its hat.
  await blocks
    .locator('[data-id="b/rules/0"] > .blocklyPath')
    .first()
    .click({ position: HAT_EDGE });
  await expect(marked(python).first()).toContainText("life.rule(");
  await expect(marked(python).last()).toContainText(SET.text);
  await expect(marked(typescript).first()).toContainText("life.rule(");
  await expect(marked(typescript).last()).toHaveText("});");
  await page.screenshot({
    path: join(SCREENSHOTS, `${info.project.name}-view-selection-block.png`),
  });
});

test("keeps the statement being typed marked in the other views as they are drawn again", async ({
  page,
}) => {
  const { blocks, python, typescript } = await openViews(page);
  const line = typescript.locator(".cm-line").filter({ hasText: SET.text });
  await line.click();
  await page.keyboard.press("End");
  // Before the closing bracket and semicolon, so the number the rule sets grows by a digit.
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.insertText("1");
  await expect(python).toContainText("else 1.0)");
  await expectMarked(python, SET.text);
  await expect(outlined(blocks)).toHaveCount(1);
  await expect(blocks.locator(`[data-linked][data-id^="${SET.block}"]`)).toBeVisible();
  await expect(typescript).toBeFocused();
});

test("shows what is selected in one code view from the start of its line in the other, however far that was scrolled sideways", async ({
  page,
}) => {
  await page.setViewportSize(TWO_CODE_VIEWS);
  await page.goto("/#/model/life");
  await expect(page.getByRole("region", { name: "Model editor" })).toBeVisible({
    timeout: EDITOR_OPEN_MS,
  });
  await moveSource(page, "main");
  await showOnly(page, "TypeScript");
  await showView(page, "Python");
  await scrollToLineEnds(page, "Python");
  await viewFrame(page, "TypeScript").locator(".cm-line").filter({ hasText: COUNT.text }).click();
  await expectMarked(viewFrame(page, "Python"), COUNT.text);
  await expect.poll(async () => sidewaysOf(page, "Python")).toBe(0);
});
