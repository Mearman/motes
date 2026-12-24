import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";
import { bestPracticeViolations } from "./support/axe.ts";
import { ROUTE_PAGES } from "./support/route-pages.ts";
import { settleColours } from "./support/settle.ts";
import { test } from "./support/stall-diagnostics.ts";
import { fieldInView, showView } from "./support/views.ts";

/** A phone and a desktop, which lay the landmarks out differently. Their structure does not depend on the colour scheme, so one scheme is checked. */
const PHONE = { height: 800, width: 375 } as const;
const DESKTOP = { height: 900, width: 1440 } as const;
const WINDOWS = [PHONE, DESKTOP] as const;
/** A desktop wide enough for two of the editor's views but not three, so turning on the third asks which to keep. */
const FULL_HD = { height: 1080, width: 1920 } as const;
/** Opening a page on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;
/** The pages of every kind of route the router reads. */
const PAGES = Object.values(ROUTE_PAGES).flat();

/**
 * Opens a page and waits for its heading.
 * @param page - The page.
 * @param hash - The fragment that opens it.
 * @param heading - Its level-one heading.
 */
async function open(page: Page, hash: string, heading: string): Promise<void> {
  await page.goto(`/${hash}`);
  await expect(page.getByRole("heading", { exact: true, level: 1, name: heading })).toBeVisible({
    timeout: OPEN_MS,
  });
}

/**
 * Expects axe's best-practice rules to find nothing on the page as it stands.
 * @param page - The page.
 */
async function expectNone(page: Page): Promise<void> {
  await settleColours(page);
  expect(await bestPracticeViolations(page)).toEqual([]);
}

/**
 * Opens a new block model with its blocks drawn, which a phone shows under Source.
 * @param page - The page, at the window it is checked at.
 * @param width - The window's width.
 */
async function openBlocks(page: Page, width: number): Promise<void> {
  await open(page, "#/new", "My model");
  if (width === PHONE.width) {
    await page
      .getByRole("radiogroup", { name: "Show" })
      .getByText("Source", { exact: true })
      .click();
  }
  await showView(page, "Blocks");
}

for (const window of WINDOWS) {
  const at = `at ${String(window.width)} wide`;

  for (const route of PAGES) {
    test(`the ${route.name} page ${at} passes axe's best-practice rules`, async ({ page }) => {
      await page.setViewportSize(window);
      await open(page, route.hash, route.heading);
      await expectNone(page);
    });
  }

  test(`the block editor, its context menu and a field's editor ${at} pass axe's best-practice rules`, async ({
    page,
  }) => {
    await page.setViewportSize(window);
    await openBlocks(page, window.width);
    await expectNone(page);
    const field = await fieldInView(page);
    await field.click({ button: "right" });
    await expect(page.locator(".blocklyContextMenu")).toBeVisible();
    await expectNone(page);
    await page.keyboard.press("Escape");
    await expect(page.locator(".blocklyContextMenu")).toBeHidden();
    await field.click();
    // A typed field opens its input, with a dropdown beside it for some; a choice field opens the dropdown alone.
    await expect(
      page.locator("input.blocklyHtmlInput").or(page.locator(".blocklyDropDownDiv")).first(),
    ).toBeVisible();
    await expectNone(page);
  });

  test(`the command palette and the shortcuts dialog ${at} pass axe's best-practice rules`, async ({
    page,
  }) => {
    await page.setViewportSize(window);
    await open(page, "#/model/life", "Game of Life");
    await page.keyboard.press("ControlOrMeta+K");
    const search = page.getByRole("textbox", { name: "Search commands and models" });
    await expect(search).toBeFocused();
    await expectNone(page);
    await page.keyboard.press("Escape");
    await expect(search).toBeHidden();
    await page.keyboard.press("Shift+?");
    await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeVisible();
    await expectNone(page);
  });

  test(`the dialog that deletes a saved model ${at} passes axe's best-practice rules`, async ({
    page,
  }) => {
    await page.setViewportSize(window);
    await open(page, "#/mine", "My models");
    await page.getByRole("button", { name: "Start from Game of Life" }).click();
    await expect(page).toHaveURL(/#\/mine\/[\da-f-]+/u);
    await open(page, "#/mine", "My models");
    await page
      .getByRole("region", { name: "Saved" })
      .getByRole("button", { name: /^Delete /u })
      .click();
    await expect(page.getByRole("dialog", { name: "Delete the model?" })).toBeVisible();
    await expectNone(page);
  });

  test(`the dialog that resets the layout ${at} passes axe's best-practice rules`, async ({
    page,
  }) => {
    await page.setViewportSize(window);
    await open(page, "#/model/life", "Game of Life");
    if (window.width === PHONE.width) {
      await page.getByRole("button", { exact: true, name: "Open the side panel" }).click();
    }
    await page
      .getByRole("navigation", { name: "Activities" })
      .getByRole("button", { exact: true, name: "Settings" })
      .click();
    await page.getByRole("button", { name: "Reset the layout" }).click();
    await expect(page.getByRole("dialog", { name: "Reset the layout?" })).toBeVisible();
    await expectNone(page);
  });
}

test("the events drawer of a phone passes axe's best-practice rules", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await open(page, "#/model/life", "Game of Life");
  await page.getByRole("button", { name: "Show the bottom panel" }).click();
  await expect(page.getByRole("dialog", { name: "Events" })).toBeVisible();
  await expectNone(page);
});

test("a phone's menu of a box's axes and cut passes axe's best-practice rules", async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  await page.goto("/#/model/life-cubic");
  await expect(page.getByTestId("world-canvas")).toHaveAttribute("data-frames", /^[1-9]\d*$/u, {
    timeout: OPEN_MS,
  });
  await page.getByRole("button", { name: "Axes and cut" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expectNone(page);
});

test("the dialog that asks which view to keep passes axe's best-practice rules", async ({
  page,
}) => {
  await page.setViewportSize(FULL_HD);
  await open(page, "#/model/life", "Game of Life");
  const editor = page.getByRole("region", { name: "Model editor" });
  await expect(editor).toHaveAttribute("data-measured", "true", { timeout: OPEN_MS });
  await editor
    .getByRole("group", { name: "Views" })
    .getByRole("button", { exact: true, name: "Python" })
    .click();
  await expect(page.getByRole("dialog", { name: "Show Python" })).toBeVisible();
  await expectNone(page);
});
