import { expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { failingModel } from "../test/support/failing-models.ts";
import { codeLink } from "./support/code-links.ts";
import { BLOCKLY_ITEMS } from "./support/floating-sites.ts";
import { openModel, openSourceView } from "./support/floating-steps.ts";
import { popupProblems, restingProblems } from "./support/popup-legibility.ts";
import type { Legible } from "./support/popup-legibility.ts";
import { test } from "./support/stall-diagnostics.ts";
import { fieldInView, viewFrame } from "./support/views.ts";

const SCHEMES = ["light", "dark"] as const;
/** A window wide enough for the source beside the world. */
const WINDOW = { height: 900, width: 1440 };
/** Opening a model and running it to where it fails on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;
/** The least width and height of a control the pointer presses: WCAG 2.2 SC 2.5.8 Target Size (Minimum). */
const TARGET_MIN_PX = 24;
/** A statement's block of the Game of Life, and a point of it that is on no field. */
const STATEMENT_BLOCK = '[data-id="b/rules/0/body/0"]';
const STATEMENT = `${STATEMENT_BLOCK} > .blocklyPath`;
const STATEMENT_EDGE = { x: 6, y: 6 };
/** What is written in a comment, so there are words in it to read. */
const NOTE = "Counts the cells around this one";

/** A surface one of the editors draws over or beside the program, and how the user opens it. */
interface Surface extends Legible {
  readonly open: (page: Page) => Promise<void>;
}

/**
 * Opens the blocks of the Game of Life.
 * @param page - The page.
 */
async function openBlocks(page: Page): Promise<void> {
  await openModel(page, "#/model/life");
  await openSourceView(page, "Blocks");
}

/**
 * A point of the blocks' workspace that no block covers, relative to the workspace's background.
 * @param page - The page, with the blocks shown.
 * @returns The point.
 * @throws Error when blocks cover every point looked at.
 */
async function emptyPoint(page: Page): Promise<{ readonly x: number; readonly y: number }> {
  // Page script, as text, since the checks are compiled without the DOM's types: the first point of a grid that is the workspace's own background.
  const point: unknown = await page.evaluate(`(() => {
    const background = document.querySelector(".blocklyMainBackground");
    const box = background.getBoundingClientRect();
    const steps = 12;
    for (let row = steps - 1; row >= 0; row -= 1) {
      for (let column = steps - 1; column >= 0; column -= 1) {
        const x = box.left + ((column + 0.5) / steps) * box.width;
        const y = box.top + ((row + 0.5) / steps) * box.height;
        if (document.elementFromPoint(x, y) === background) return { x: x - box.left, y: y - box.top };
      }
    }
    return null;
  })()`);
  if (typeof point !== "object" || point === null || !("x" in point) || !("y" in point)) {
    throw new Error("no point of the workspace is free of blocks");
  }

  return { x: Number(point.x), y: Number(point.y) };
}

/**
 * Opens a model whose rule fails at the tick its link opens at, so its source is marked with where.
 * @param page - The page.
 */
async function openFailing(page: Page): Promise<void> {
  await page.goto(`/${await codeLink("typescript", { source: failingModel("rule") })}`);
  await expect(page.getByRole("alert").filter({ hasText: "The model stopped" })).toBeVisible({
    timeout: OPEN_MS,
  });
}

/**
 * Puts the caret in the TypeScript of the open model.
 * @param page - The page.
 * @returns The view.
 */
async function focusCode(page: Page): Promise<Locator> {
  await openSourceView(page, "TypeScript");
  const code = viewFrame(page, "TypeScript");
  await code.locator(".cm-line").first().click();

  return code;
}

/**
 * Copies a block, which the block editor says in a notice, and rests the pointer on the notice so that it stays.
 * @param page - The page.
 */
async function openNotice(page: Page): Promise<void> {
  await openBlocks(page);
  await page.locator(STATEMENT).first().click({ position: STATEMENT_EDGE });
  // Blockly takes the key of the system the browser says it runs on, which WebKit gives as a Mac wherever it runs.
  const command = await page.evaluate<boolean>("/Mac/u.test(navigator.userAgent)");
  await page.keyboard.press(command ? "Meta+c" : "Control+c");
  // A notice closes itself after a few seconds unless the pointer rests on it.
  await page.locator(".blocklyToast").hover();
}

/** The surfaces the block editor and the code editor open that the workbench's own list of popups (`e2e/support/floating-sites.ts`) leaves out, since they belong to the program's page and not to the window. */
const SURFACES: Readonly<Record<string, Surface>> = {
  "a comment on a block": {
    open: async (page) => {
      await openBlocks(page);
      await page.locator(STATEMENT).first().click({ button: "right", position: STATEMENT_EDGE });
      await page.getByRole("menuitem", { name: "Add Comment" }).click();
      await page.locator(`${STATEMENT_BLOCK} > .blocklyCommentIcon`).click();
      const words = page.locator(".blocklyTextInputBubble textarea");
      await words.fill(NOTE);
      await expect(words).toHaveValue(NOTE);
    },
    opening: "unasked",
    selector: ".blocklyTextInputBubble",
  },
  "a notice of the block editor": {
    open: openNotice,
    opening: "hover",
    selector: ".blocklyToast",
  },
  "the editor of a typed field": {
    open: async (page) => {
      await openBlocks(page);
      await (await fieldInView(page, ".blocklyEditableField:not(.blocklyDropdownField)")).click();
      await expect(page.locator("input.blocklyHtmlInput")).toBeFocused();
    },
    opening: "unasked",
    selector: "input.blocklyHtmlInput",
  },
  "the menu of the workspace": {
    items: BLOCKLY_ITEMS,
    open: async (page) => {
      await openBlocks(page);
      await page
        .locator(".blocklyMainBackground")
        .first()
        .click({ button: "right", position: await emptyPoint(page) });
    },
    opening: "asked",
    selector: ".blocklyContextMenu",
  },
  "the problems of the code": {
    items: { current: "[aria-selected]", each: "li[role=option]" },
    open: async (page) => {
      await openFailing(page);
      const code = await focusCode(page);
      await expect(code.locator(".cm-lintRange-error").first()).toBeVisible();
      await page.keyboard.press("ControlOrMeta+Shift+M");
    },
    opening: "asked",
    selector: ".cm-panel-lint",
  },
  "the search of the code": {
    open: async (page) => {
      await openModel(page, "#/model/life");
      await focusCode(page);
      await page.keyboard.press("ControlOrMeta+f");
      await expect(page.locator(".cm-search input[name=search]")).toBeFocused();
    },
    opening: "asked",
    selector: ".cm-search",
  },
  "the warning on a block": {
    open: async (page) => {
      await openFailing(page);
      await openSourceView(page, "Blocks");
      await page.locator(".blocklyWarningIcon").first().click();
    },
    opening: "unasked",
    selector: ".blocklyTextBubble",
  },
};

for (const scheme of SCHEMES) {
  test(`a notice of the block editor is on the page's own surface in the ${scheme} scheme`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize(WINDOW);
    await openNotice(page);
    const surface: unknown = await page.evaluate("getComputedStyle(document.body).backgroundColor");
    // Black words on a white notice pass every contrast rule in the dark scheme too, so its surface is read as well.
    await expect(page.locator(".blocklyToast")).toHaveCSS("background-color", String(surface));
    const small: unknown = await page.evaluate(`(() => {
      const { height, width } = document.querySelector(".blocklyToastCloseButton").getBoundingClientRect();
      return Math.min(height, width) < ${String(TARGET_MIN_PX)} ? [width + " by " + height] : [];
    })()`);
    expect(small, "the button that closes the notice is too small").toEqual([]);
  });
}

for (const [name, surface] of Object.entries(SURFACES)) {
  for (const scheme of SCHEMES) {
    test(`${name} reads as it should in the ${scheme} scheme, to the eye and to assistive technology`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize(WINDOW);
      await surface.open(page);
      await expect(
        page.locator(surface.selector).filter({ visible: true }).first(),
        `${name} did not open`,
      ).toBeVisible();
      expect(
        surface.opening === "hover"
          ? await restingProblems(page, surface.selector)
          : await popupProblems(page, surface),
      ).toEqual([]);
    });
  }
}
