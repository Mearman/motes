import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import type { Page } from "@playwright/test";
import { waitForBlocksWhole } from "./support/blocks-whole.ts";
import { moveSource } from "./support/dock.ts";
import { CONTRAST_HELPERS } from "./support/page-contrast.ts";
import { settleColours } from "./support/settle.ts";
import { VIEWS, showOnly, showView } from "./support/views.ts";

const SCHEMES = ["light", "dark"] as const;
const PHONE = { height: 800, width: 375 } as const;
const DESKTOP = { height: 900, width: 1440 } as const;
/** The least share of the blocks pane's width the workspace keeps on a phone, as a fraction, where the toolbox of categories is not the first thing the pane shows. */
const WORKSPACE_MIN_SHARE = 0.8;
/** The height in pixels the form that runs the program may take beyond its tallest control: its padding and border above and below, and the margin above its empty outcome line. */
const FORM_CHROME_PX = 28;
/** The most of the Python view's frame the form that runs the program may take, as a fraction: the rest is the program. */
const FORM_MAX_SHARE = 0.15;
/** The least contrast of text against its background: WCAG 2.2 SC 1.4.3 Contrast (Minimum), level AA. */
const TEXT_MIN = 4.5;
/** Opening the model page and drawing its source on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;

/**
 * Opens the game of life's source on a phone, which shows the source in a pane of its own.
 * @param page - The page.
 */
async function openSourceOnPhone(page: Page): Promise<void> {
  await page.setViewportSize(PHONE);
  await page.goto("/#/model/life");
  await expect(page.locator('[data-world-ready="true"]')).toBeAttached({ timeout: OPEN_MS });
  await page.getByRole("radiogroup", { name: "Show" }).getByText("Source", { exact: true }).click();
}

/**
 * Run in the page: the share of the blocks pane's width the workspace has, the toolbox of categories taken away.
 * It is page script, so it is written as text, outside this file's types.
 */
const WORKSPACE_SHARE = `(() => {
  const host = document.querySelector('[role="region"][aria-label="Block workspace"]');
  const toolbox = host.querySelector(".blocklyToolbox");
  const drawn = toolbox !== null && getComputedStyle(toolbox).display !== "none" && getComputedStyle(host.querySelector(".blocklyToolboxDiv") ?? toolbox).display !== "none";
  const width = host.getBoundingClientRect().width;
  return (width - (drawn ? toolbox.getBoundingClientRect().width : 0)) / width;
})()`;

test("the block workspace has most of a phone's width, the categories a button away", async ({
  page,
}) => {
  await openSourceOnPhone(page);
  await showView(page, "Blocks");
  await waitForBlocksWhole(page, OPEN_MS);
  const share: unknown = await page.evaluate(WORKSPACE_SHARE);
  expect(share).toBeGreaterThanOrEqual(WORKSPACE_MIN_SHARE);
  const categories = page
    .getByRole("toolbar", { name: "Block tools" })
    .getByRole("button", { name: "Toolbox" });
  await categories.click();
  await expect(categories).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".blocklyToolbox")).toBeVisible();
});

test("the block workspace shows its categories at a desktop's width", async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await page.goto("/#/model/life");
  await showView(page, "Blocks");
  await waitForBlocksWhole(page, OPEN_MS);
  await expect(page.locator(".blocklyToolbox")).toBeVisible();
});

for (const scheme of SCHEMES) {
  test(`the buttons that pick the views are drawn in the ${scheme} scheme's colours when all three are shown`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize(DESKTOP);
    await page.goto("/#/model/life");
    await expect(page.locator('[data-world-ready="true"]')).toBeAttached({ timeout: OPEN_MS });
    // The side panel takes the width a third view needs beside the other two, so it is hidden, and the source moves to the main area.
    await page.getByRole("button", { name: "Hide the side panel" }).click();
    await moveSource(page, "main");
    await VIEWS.reduce(async (previous, view) => {
      await previous;
      await showView(page, view);
    }, Promise.resolve());
    await settleColours(page);
    // Page script, as text: each pressed toggle's text against its background, and whether the background is lighter than the text in the light scheme and darker in the dark.
    const reading: unknown = await page.evaluate(`(() => {
      ${CONTRAST_HELPERS}
      const toggles = [...document.querySelectorAll('[role="group"][aria-label="Views"] button[aria-pressed="true"]')];
      return toggles.map((toggle) => {
        const style = getComputedStyle(toggle);
        const background = behind(toggle);
        const text = drawn(rgba(style.color), background);
        return {
          contrast: ratio(text, background) >= ${String(TEXT_MIN)},
          polarity: ${String(scheme === "light")} ? luminance(background) > luminance(text) : luminance(background) < luminance(text),
          name: toggle.textContent,
        };
      });
    })()`);
    expect(reading).toEqual(VIEWS.map((name) => ({ contrast: true, name, polarity: true })));
  });
}

/** Where the Python view is read: alone on a phone, alone on a desktop, and as the third of three views side by side on a desktop, where it is narrowest. */
const PYTHON_PLACES = ["phone", "desktop", "split"] as const;

for (const place of PYTHON_PLACES) {
  test(`the form that runs the Python program is one row under its code on a ${place} window`, async ({
    page,
  }) => {
    await page.setViewportSize(place === "phone" ? PHONE : DESKTOP);
    await page.goto("/#/model/life");
    await expect(page.locator('[data-world-ready="true"]')).toBeAttached({ timeout: OPEN_MS });
    if (place === "phone") {
      await page
        .getByRole("radiogroup", { name: "Show" })
        .getByText("Source", { exact: true })
        .click();
    }
    if (place === "split") {
      await page.getByRole("button", { name: "Hide the side panel" }).click();
      await moveSource(page, "main");
      await VIEWS.reduce(async (previous, view) => {
        await previous;
        await showView(page, view);
      }, Promise.resolve());
    } else {
      await showOnly(page, "Python");
    }
    const form = page.getByRole("form", { name: "Run in Python" });
    const frame = await page.locator('section[aria-label="Python"]').boundingBox();
    const box = await form.boundingBox();
    const code = await page.locator('section[aria-label="Python"] .cm-scroller').boundingBox();
    const fields = await Promise.all(
      [
        form.getByRole("textbox", { name: "Seed" }),
        form.getByRole("textbox", { name: "Ticks" }),
        form.getByRole("button", { name: "Run in Python" }),
        form.getByRole("button", { name: "Check in Python" }),
      ].map(async (control) => control.boundingBox()),
    );
    if (frame === null || box === null || code === null || fields.includes(null)) {
      throw new Error("the Python view, its form or its code is not laid out");
    }
    // Every control is whole inside the form.
    for (const field of fields) {
      expect(field === null ? 0 : field.x + field.width).toBeLessThanOrEqual(box.x + box.width);
    }
    // The form is under the code, never over a line of it.
    expect(box.y).toBeGreaterThanOrEqual(code.y + code.height - 1);
    // One row: the controls share their vertical centre, to a pixel.
    const centres = fields.map((field) => (field === null ? 0 : field.y + field.height / 2));
    expect(Math.max(...centres) - Math.min(...centres)).toBeLessThanOrEqual(1);
    // Nothing but the controls and the form's own padding and border takes height from the code.
    const tallest = Math.max(...fields.map((field) => (field === null ? 0 : field.height)));
    expect(box.height - tallest).toBeLessThanOrEqual(FORM_CHROME_PX);
    expect(box.height / frame.height).toBeLessThanOrEqual(FORM_MAX_SHARE);
  });
}
