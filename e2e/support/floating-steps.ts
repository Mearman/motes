import { expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { printTypeScript } from "../../src/document/index.ts";
import { diskTemplates } from "../../test/support/documents.ts";
import { FAILING_STEPS, failingModel } from "../../test/support/failing-models.ts";
import { waitForBlocksWhole } from "./blocks-whole.ts";
import { codeLink } from "./code-links.ts";
import { POPUPS } from "./floating-sites.ts";
import type { HoverName, OpenedName, TooltipState } from "./floating-sites.ts";
import { READY_MS } from "./offline.ts";
import { pressBlock } from "./press-block.ts";
import { fieldInView, showOnly, showView, viewFrame } from "./views.ts";
import { pageReady } from "./page-ready.ts";

/** Opening a page and building its world on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;
/** How long one request for completions is given to show them before it is made again. */
const ASK_MS = 2000;
/** The width below which the workbench collapses its docks to tabs, as `e2e/dock.e2e.spec.ts` reads it. */
const PHONE_BELOW_PX = 768;
/** A size other than the Game of Life's own, so the parameter offers its reset. */
const OTHER_SIZE = "64";
/** How many cells the Game of Life has along each side as it opens. */
const LIFE_SIDE = 48;
/** How long a control is given to take the focus a press of Tab moved, before Tab is pressed again. */
const FOCUS_MS = 100;
/** The label of a slider at its greatest value, where it stands nearest the window's edge. */
const SPEED = "Speed";

/**
 * Whether the page is laid out for a phone.
 * @param page - The page.
 * @returns True below the width the docks collapse at.
 */
function onPhone(page: Page): boolean {
  return (page.viewportSize()?.width ?? 0) < PHONE_BELOW_PX;
}

/**
 * Opens a model and waits for its world.
 * @param page - The page.
 * @param hash - The fragment that opens it.
 */
export async function openModel(page: Page, hash: string): Promise<void> {
  await page.goto(`/${hash}`);
  await expect(page.locator('[data-world-ready="true"]')).toBeAttached({ timeout: OPEN_MS });
}

/**
 * Opens a page that is no model and waits for its heading.
 * @param page - The page.
 * @param hash - The fragment that opens it.
 * @param heading - The heading.
 */
async function openPage(page: Page, hash: string, heading: string): Promise<void> {
  await page.goto(`/${hash}`);
  await pageReady(page, heading, OPEN_MS);
}

/**
 * Presses Tab until a control has the focus.
 * @param page - The page.
 * @param control - The control.
 */
async function tabTo(page: Page, control: Readonly<Locator>): Promise<void> {
  await expect(async () => {
    await page.keyboard.press("Tab");
    await expect(control).toBeFocused({ timeout: FOCUS_MS });
  }).toPass({ timeout: OPEN_MS });
}

/** The panels of a model by their names on a desktop, and the shorter names of their tabs on a phone. */
const PANEL_TABS = { Inspector: "Inspect", Layers: "Layers", Table: "Table" } as const;

/**
 * Shows a panel of the open model.
 * @param page - The model's page.
 * @param panel - The panel.
 */
export async function openPanel(page: Page, panel: keyof typeof PANEL_TABS): Promise<void> {
  const name = onPhone(page) ? PANEL_TABS[panel] : panel;
  const tab = page.getByRole("tab", { exact: true, name });
  await tab.click();
  await expect(tab).toHaveAttribute("aria-selected", "true");
}

/**
 * Shows the open model's source in one view.
 * @param page - The model's page.
 * @param view - The view.
 */
export async function openSourceView(
  page: Page,
  view: "Blocks" | "Python" | "TypeScript",
): Promise<void> {
  if (onPhone(page)) {
    await page
      .getByRole("radiogroup", { name: "Show" })
      .getByText("Source", { exact: true })
      .click();
  }
  await showOnly(page, view);
  if (view === "Blocks") {
    await waitForBlocksWhole(page, OPEN_MS);
  }
}

/**
 * Presses the first cell of the open model's world, which shows its readout.
 * @param page - The model's page.
 * @param side - How many cells the world has along each side.
 * @throws Error when the world is not laid out.
 */
export async function pressCell(page: Page, side: number): Promise<void> {
  const world = page.getByRole("img", { name: / at tick \d+$/u });
  const box = await world.boundingBox();
  if (box === null) {
    throw new Error("the world is not laid out");
  }
  await world.click({ position: { x: box.width / side / 2, y: box.height / side / 2 } });
  await expect(page.getByTestId("inspector-readout")).toBeVisible();
}

/**
 * Opens the side panel on a page, which a phone keeps in a drawer.
 * @param page - The page.
 */
async function openSide(page: Page): Promise<void> {
  if (onPhone(page)) {
    await page.getByRole("button", { exact: true, name: "Open the side panel" }).click();
  }
  // The drawer slides in from the left edge: open, its left edge is the window's.
  await expect
    .poll(async () => (await page.getByRole("navigation", { name: "Activities" }).boundingBox())?.x)
    .toBe(0);
}

/** The Game of Life with a parameter that is a short choice, which no model of the library has. */
const SHORT_CHOICE = printTypeScript(await life()).text.replace(
  /^(?<size>const size = .*)$/mu,
  '$<size>\nconst mood = life.choice("mood", { choices: ["calm", "wild"], initial: "calm" });',
);

/**
 * The document of the Game of Life.
 * @returns The document.
 * @throws Error when the library has none.
 */
async function life(): Promise<Parameters<typeof printTypeScript>[0]> {
  const document = await diskTemplates("life");
  if (document === undefined) {
    throw new Error("the library has no Game of Life");
  }

  return document;
}

/** How the page is brought to each state the tooltips are read in. */
export const REACH: Readonly<Record<TooltipState, (page: Page) => Promise<void>>> = {
  "a box's world": async (page) => {
    await openModel(page, "#/model/life-cubic");
  },
  "a choice changed": async (page) => {
    await openModel(page, "#/model/forest-fire");
    await page.getByRole("combobox", { name: "neighbourhood" }).click();
    await page.getByRole("option", { name: "moore" }).click();
  },
  "a hypercube's world": async (page) => {
    await openModel(page, "#/model/life-hypercubic");
  },
  "a model's docked source": async (page) => {
    await openModel(page, "#/model/life");
  },
  "a model's world": async (page) => {
    await openModel(page, "#/model/life");
  },
  "a parameter changed": async (page) => {
    await openModel(page, "#/model/life");
    await page.getByRole("textbox", { name: "size" }).fill(OTHER_SIZE);
    // A tooltip shows only while its control is in view, not scrolled out of its pane.
    await page.getByRole("button", { name: "Reset size to default" }).scrollIntoViewIfNeeded();
  },
  "a short choice changed": async (page) => {
    await openModel(page, await codeLink("typescript", { source: SHORT_CHOICE, tick: 0 }));
    await page.getByRole("radiogroup", { name: "mood" }).getByText("wild", { exact: true }).click();
  },
  "data saver": async (page) => {
    // The browser asks the page to save data, so the app saves its shell but leaves the Python runtime until asked.
    await page.addInitScript(
      `Object.defineProperty(Navigator.prototype, "connection", { configurable: true, get: () => ({ saveData: true }) });`,
    );
    await openPage(page, "#/", "Models");
    await expect(page.getByTestId("offline-status")).toHaveAttribute("data-offline", "deferred", {
      timeout: READY_MS,
    });
  },
  "the blocks": async (page) => {
    await openModel(page, "#/model/life");
    await openSourceView(page, "Blocks");
  },
  "the events": async (page) => {
    await openModel(page, "#/model/life");
    await page.getByRole("button", { name: "Show the bottom panel" }).click();
    await expect(page.getByRole("dialog", { name: "Events" })).toBeVisible();
  },
  "the gallery": async (page) => {
    await openPage(page, "#/", "Models");
  },
  "the inspector": async (page) => {
    await openModel(page, "#/model/life");
    await openPanel(page, "Inspector");
    await page
      .getByRole("button", { name: "Copy digest from the inspector" })
      .scrollIntoViewIfNeeded();
  },
  "the Python": async (page) => {
    await openModel(page, "#/model/life");
    await openSourceView(page, "Python");
    await expect(page.getByRole("button", { name: "Check in Python" })).toBeEnabled();
  },
  "the side panel": async (page) => {
    await openPage(page, "#/", "Models");
    await openSide(page);
  },
  "the table of a run": async (page) => {
    await openModel(page, "#/model/life");
    await openPanel(page, "Table");
  },
};

/**
 * What a popup is on the page.
 * @param page - The page.
 * @param name - The popup.
 * @returns It, drawn.
 */
function shown(page: Page, name: OpenedName): Locator {
  return page.locator(POPUPS[name].selector).filter({ visible: true });
}

/** How each popup the user, the app or the focus opens is opened. */
export const OPEN: Readonly<Record<OpenedName, (page: Page) => Promise<void>>> = {
  "a block's dropdown": async (page) => {
    await openModel(page, "#/model/life");
    await openSourceView(page, "Blocks");
    await (await fieldInView(page, ".blocklyDropdownField")).click();
  },
  "a block's menu": async (page) => {
    await openModel(page, "#/model/life");
    await openSourceView(page, "Blocks");
    await (await fieldInView(page)).click({ button: "right" });
  },
  "a choice's options": async (page) => {
    await openModel(page, "#/model/forest-fire");
    await page.getByRole("combobox", { name: "neighbourhood" }).click();
  },
  "a landmark's options": async (page) => {
    await openModel(page, "#/model/heavens-river");
    await openPanel(page, "Layers");
    await page.getByRole("combobox", { name: "Landmark" }).click();
  },
  "a panel's move menu": async (page) => {
    await openModel(page, "#/model/life");
    await page.getByRole("button", { name: "Move Source" }).click();
  },
  "a toast": async (page) => {
    await openModel(page, "#/model/life");
    await page.getByRole("button", { exact: true, name: "Copy link" }).click();
    // A toast closes itself after a few seconds unless it holds the focus.
    await shown(page, "a toast").getByRole("button", { name: "Dismiss" }).focus();
  },
  "a toast of the blocks": async (page) => {
    await openModel(page, "#/model/life");
    await openSourceView(page, "Blocks");
    // The hat its setup hangs from, which shows a part of its own; the block of the whole model is under its fields.
    const block = viewFrame(page, "Blocks").locator('[data-id="b/setup"]');
    await pressBlock(page, block);
    await expect(block).toHaveClass(/\bblocklySelected\b/u);
    // The blocks say how to paste a block once one is copied.
    await page.keyboard.press("ControlOrMeta+C");
  },
  "an axis's options": async (page) => {
    await openModel(page, "#/model/life-hypercubic");
    await (onPhone(page)
      ? page.getByRole("button", { name: "Axes and cut" }).click()
      : openPanel(page, "Layers"));
    await page.getByRole("combobox", { name: "In depth" }).click();
  },
  "code completions": async (page) => {
    await openModel(page, "#/model/life");
    await openSourceView(page, "TypeScript");
    await viewFrame(page, "TypeScript").locator(".cm-line").nth(1).click();
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");
    await page.keyboard.type("co");
    // Completions still being found are dropped by any change of the selection, one the browser reports late included, so they are asked for by their own key until they show.
    await expect(async () => {
      await page.keyboard.press("Control+Space");
      await expect(shown(page, "code completions")).toBeVisible({ timeout: ASK_MS });
    }).toPass({ timeout: OPEN_MS });
  },
  "the axes and cut": async (page) => {
    await openModel(page, "#/model/life-hypercubic");
    await page.getByRole("button", { name: "Axes and cut" }).click();
  },
  "the block search": async (page) => {
    await openModel(page, "#/model/life");
    await openSourceView(page, "Blocks");
    await page.getByRole("button", { name: "Find a block" }).click();
  },
  "the camera tools": async (page) => {
    await openModel(page, "#/model/life-cubic");
  },
  "the choice of a view": async (page) => {
    await openModel(page, "#/model/life");
    const editor = page.getByRole("region", { name: "Model editor" });
    await expect(editor).toHaveAttribute("data-measured", "true");
    await editor
      .getByRole("group", { name: "Views" })
      .getByRole("button", { exact: true, name: "Python" })
      .click();
  },
  "the command palette": async (page) => {
    await openModel(page, "#/model/life");
    await page.keyboard.press("ControlOrMeta+K");
  },
  "the deletion of a model": async (page) => {
    await openPage(page, "#/mine", "My models");
    await page.getByRole("button", { name: "Start from Game of Life" }).click();
    await expect(page).toHaveURL(/#\/mine\/[\da-f-]+/u);
    await openPage(page, "#/mine", "My models");
    await page
      .getByRole("region", { name: "Saved" })
      .getByRole("button", { name: /^Delete /u })
      .click();
  },
  "the events drawer": async (page) => {
    await openModel(page, "#/model/life");
    await page.getByRole("button", { name: "Show the bottom panel" }).click();
  },
  "the first model's hint": async (page) => {
    await openModel(page, "#/new");
    await showView(page, "Blocks");
  },
  "the keys of a box": async (page) => {
    await openModel(page, "#/model/life-cubic");
    // Tab, and not a call to focus it, since the words are for a reader who came by the keyboard.
    await page.getByRole("slider", { name: SPEED }).focus();
    await tabTo(page, page.getByTestId("world-canvas"));
  },
  "the keys of a slice": async (page) => {
    await openModel(page, "#/model/life");
    await page.getByRole("slider", { name: SPEED }).focus();
    await tabTo(page, page.getByRole("button", { exact: true, name: "Pick a cell" }));
  },
  "the readout of a cell": async (page) => {
    await openModel(page, "#/model/life");
    await pressCell(page, LIFE_SIDE);
  },
  "the reset of the layout": async (page) => {
    await openModel(page, "#/model/life");
    await openSide(page);
    await page
      .getByRole("navigation", { name: "Activities" })
      .getByRole("button", { exact: true, name: "Settings" })
      .click();
    await page.getByRole("button", { name: "Reset the layout" }).click();
  },
  "the shortcuts": async (page) => {
    await openModel(page, "#/model/life");
    await page.keyboard.press("Shift+?");
  },
  "the skip link": async (page) => {
    await openModel(page, "#/model/life");
    await page.keyboard.press("Tab");
    await expect(shown(page, "the skip link")).toBeFocused();
  },
};

/** What the pointer rests on to open each popup that opens under it, once the page is brought to where it can. */
export const REST_ON: Readonly<Record<HoverName, (page: Page) => Promise<Locator>>> = {
  "a block's tooltip": async (page) => {
    await openModel(page, "#/model/life");
    await openSourceView(page, "Blocks");

    return fieldInView(page);
  },
  "a line's error": async (page) => {
    await openModel(page, await codeLink("typescript", { source: failingModel("rule"), tick: 0 }));
    await openSourceView(page, "TypeScript");
    // Text that reads as no program is marked with a message that names what was expected.
    const line = viewFrame(page, "TypeScript")
      .locator(".cm-line")
      .filter({ hasText: FAILING_STEPS.rule });
    await line.click();
    await page.keyboard.press("End");
    await page.keyboard.insertText(" let");
    // The completions the editor offers for what was typed are read on their own.
    await page.keyboard.press("Escape");

    return page.locator(".cm-lintRange-error").first();
  },
  "a slider's label": async (page) => {
    await openModel(page, "#/model/life");
    const thumb = page.getByRole("slider", { name: SPEED });
    await thumb.press("End");

    return thumb;
  },
};
