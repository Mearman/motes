import AxeBuilder from "@axe-core/playwright";
import { expect } from "@playwright/test";
import type { Browser, Page } from "@playwright/test";
import { createModelWorld } from "@mearman/motes-wasm";
import { printPython, printTypeScript } from "../src/document/index.ts";
import { decodeState, deflateCodec, fnv1a64 } from "../src/web/index.ts";
import { diskTemplates } from "../test/support/documents.ts";
import { CODE_HEADINGS } from "./support/code-links.ts";
import { captureCopies, copiedLink } from "./support/copied-link.ts";
import { editSalt, NEW_SALT, shownDigest } from "./support/life-editing.ts";
import { settleColours } from "./support/settle.ts";
import { diagnosedIn, observe, test } from "./support/stall-diagnostics.ts";
import { showOnly, showView, viewFrame } from "./support/views.ts";
import { pageReady } from "./support/page-ready.ts";

const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
/** Opening a page and building its world on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;
/** A phone. */
const PHONE = { height: 812, width: 375 } as const;
/** A phone of the same width that is much shorter. */
const SHORT_PHONE = { height: 667, width: 375 } as const;
/** The address of a model kept in the browser, at a state. */
const SAVED_ADDRESS = /#\/mine\/[\da-f-]+\/\d+\.[\w.-]+$/u;
/** The heading of a copy of the Game of Life. */
const COPY_HEADING = "Game of Life, copied from the motes library";

/**
 * Checks a page is headed by a model's name.
 * @param page - The page.
 * @param name - The heading's text.
 */
async function headed(page: Page, name: string): Promise<void> {
  await pageReady(page, name, OPEN_MS);
}

/**
 * The setup's salt as the blocks show it.
 * @param page - The model's page.
 * @param salt - The salt expected.
 */
async function blocksHoldSalt(page: Page, salt: number): Promise<void> {
  await showView(page, "Blocks");
  await expect(
    viewFrame(page, "Blocks").locator('[id^="b/setup_field"].blocklyEditableField'),
  ).toContainText(String(salt), { timeout: OPEN_MS });
}

test("a template starts a model of the user's own that keeps its edits, is copied whole by its link and is deleted for good", async ({
  browser,
  page,
}) => {
  await captureCopies(page);
  await page.goto("/#/mine");
  await headed(page, "My models");
  await expect(page.getByText("Nothing is saved yet.")).toBeVisible();
  await page.getByRole("button", { name: "Start from Game of Life" }).click();
  await headed(page, COPY_HEADING);
  await shownDigest(page);
  await expect(page).toHaveURL(SAVED_ADDRESS);

  const copied = await shownDigest(page);
  await showOnly(page, "Blocks");
  await editSalt(page, "Blocks");
  await expect(page.getByRole("status", { name: "Digest" })).not.toHaveText(copied);
  await page.reload();
  await headed(page, COPY_HEADING);
  await blocksHoldSalt(page, NEW_SALT);
  const edited = await shownDigest(page);

  // The address opens only in this browser; the link that is copied opens in any.
  await page
    .getByRole("contentinfo")
    .getByRole("button", { name: "Copy a link to this page" })
    .click();
  await expect.poll(async () => copiedLink(page)).toContain("#/run/");
  const link = await copiedLink(page);
  const elsewhere = await browser.newContext();
  try {
    const other = await elsewhere.newPage();
    await diagnosedIn(await observe(other), async () => {
      await other.goto(String(link));
      await headed(other, COPY_HEADING);
      expect(await shownDigest(other)).toBe(edited);
    });
  } finally {
    await elsewhere.close();
  }

  const address = page.url();
  await page.goto("/#/mine");
  const saved = page.getByRole("region", { name: "Saved" });
  await expect(saved.getByRole("link", { name: `Open ${COPY_HEADING}` })).toBeVisible();
  await settleColours(page);
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(results.violations.map((violation) => `${violation.id}: ${violation.help}`)).toEqual([]);
  await saved.getByRole("button", { name: `Delete ${COPY_HEADING}` }).click();
  const confirm = page.getByRole("dialog").getByRole("button", { name: "Delete the model" });
  await expect(confirm).toBeVisible();
  await settleColours(page);
  const asked = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(asked.violations.map((violation) => `${violation.id}: ${violation.help}`)).toEqual([]);
  await confirm.click();
  await expect(page.getByText("Nothing is saved yet.")).toBeVisible();
  await page.goto(address);
  await headed(page, "No such model in this browser");
});

/**
 * Checks that a blank model opens on its blocks on a phone, which shows the world or the source and not both, with its hint whole and off the blocks, and that the hint can be closed there.
 * @param browser - The browser to open the phone's page in, with a storage of its own, so the hint was never closed in it.
 * @param viewport - The phone's window.
 */
async function expectHintOnPhone(
  browser: Readonly<Browser>,
  viewport: Readonly<{ height: number; width: number }>,
): Promise<void> {
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  await page.goto("/#/new");
  await headed(page, "My model");
  const hint = page.getByRole("alert").filter({ hasText: "Start with a rule" });
  await expect(hint).toBeInViewport({ ratio: 1 });
  // The topmost block, which is not the first in the page's order.
  const block = viewFrame(page, "Blocks").locator('[data-id="b/setup"]');
  await expect(block).toBeVisible({ timeout: OPEN_MS });
  // What the hint says to press, and a block to see, are there without scrolling.
  const toolbox = viewFrame(page, "Blocks").getByRole("button", { name: "Toolbox" });
  await expect(toolbox).toHaveText("Toolbox");
  await expect(toolbox).toBeInViewport({ ratio: 1 });
  await expect(block).toBeInViewport();
  const [over, under] = [await hint.boundingBox(), await block.boundingBox()];
  if (over === null || under === null) {
    throw new Error("the hint or the first block is not laid out");
  }
  expect(over.y + over.height <= under.y || under.y + under.height <= over.y).toBe(true);
  const close = page.getByRole("button", { name: "Close the hint" });
  await expect(close).toBeInViewport({ ratio: 1 });
  await close.click();
  await expect(hint).toBeHidden();
  await context.close();
}

test("a new block model opens blank with a hint until it is closed, and saving it keeps the page and the edits after it", async ({
  browser,
  page,
}) => {
  await page.goto("/#/new");
  await headed(page, "My model");
  await shownDigest(page);
  const hint = page.getByText("Start with a rule");
  await expect(hint).toBeVisible();
  // The hint speaks of blocks, so a panel too short for them opens enlarged.
  await expect(viewFrame(page, "Blocks").locator(".blocklyToolbox")).toBeVisible({
    timeout: OPEN_MS,
  });
  await expect(page.getByRole("button", { name: "Close the hint" })).toBeInViewport({ ratio: 1 });
  await page.getByRole("button", { name: "Close the hint" }).click();
  await expect(hint).toBeHidden();
  await expectHintOnPhone(browser, PHONE);

  await page.getByRole("button", { name: "Save to My models" }).click();
  await expect(page.getByText("In My models", { exact: true })).toBeVisible();
  await expect(page).toHaveURL(SAVED_ADDRESS);
  await showOnly(page, "TypeScript");
  const title = viewFrame(page, "TypeScript").locator(".cm-line").filter({ hasText: "My model" });
  await title.click();
  await page.keyboard.press("End");
  await page.keyboard.insertText(" of the wind");
  await headed(page, "My model of the wind");
  await page.goto("/#/mine");
  await page.getByRole("link", { name: "Open My model of the wind" }).click();
  await headed(page, "My model of the wind");
  await page.goto("/#/new");
  await headed(page, "My model");
  await expect(hint).toBeHidden();
});

test("a first visit to a new block model on a short phone shows its blocks, and the toolbox its hint speaks of, under the hint", async ({
  browser,
}) => {
  await expectHintOnPhone(browser, SHORT_PHONE);
});

test("a library model opens as a credited copy at the state shown", async ({ page }) => {
  await page.goto("/#/");
  await expect(
    page
      .getByRole("main")
      .getByRole("link", { name: /^Game of Life/u })
      .getByText("Blocks"),
  ).toBeVisible({ timeout: OPEN_MS });
  await page.goto("/#/model/life");
  await headed(page, "Game of Life");
  await shownDigest(page);
  await page
    .getByRole("toolbar", { name: "Run controls" })
    .getByRole("button", { exact: true, name: "Step" })
    .click();
  await expect(page.getByTestId("metrics")).toContainText("Tick 1");
  const digest = await shownDigest(page);
  await page.getByRole("button", { name: "Copy to My models" }).click();
  await headed(page, COPY_HEADING);
  await expect(page.getByTestId("metrics")).toContainText("Tick 1");
  expect(await shownDigest(page)).toBe(digest);
});

test("pasted or imported code of the block dialect is kept as blocks and code, an example outside it opens as code, and text that is no model says so", async ({
  page,
}) => {
  const template = await diskTemplates("life");
  if (template === undefined) {
    throw new Error("there is no template of the Game of Life");
  }
  await page.goto("/#/mine");
  const code = page.getByRole("textbox", { name: "A model’s code" });
  await expect(code).toHaveCSS("font-family", /monospace/u);
  await code.fill("print(1)");
  await page.getByRole("button", { name: "Open the code" }).click();
  await expect(page.getByText("This is not a model’s code.")).toBeVisible();
  await code.fill(printPython({ ...template, title: "Pasted life" }).text);
  await page.getByRole("button", { name: "Open the code" }).click();
  await headed(page, "Pasted life");
  using world = createModelWorld("life", {}, 1);
  expect(await shownDigest(page)).toBe(fnv1a64(world.serialise()));
  await expect(page).toHaveURL(SAVED_ADDRESS);

  await page.goto("/#/mine");
  await page.getByLabel("A file of a model’s code").setInputFiles({
    buffer: Buffer.from(printTypeScript({ ...template, title: "Imported life" }).text),
    mimeType: "text/plain",
    name: "imported-life.ts",
  });
  await headed(page, "Imported life");
  expect(await shownDigest(page)).toBe(fnv1a64(world.serialise()));
  await expect(page).toHaveURL(SAVED_ADDRESS);

  await page.goto("/#/mine");
  await page.getByRole("button", { name: "Open Game of Life in Python" }).click();
  await headed(page, CODE_HEADINGS.python);
  const state = await decodeState(
    new URL(page.url()).hash.slice("#/run/".length),
    deflateCodec,
    diskTemplates,
  );
  expect(state.model.kind).toBe("source");
});
