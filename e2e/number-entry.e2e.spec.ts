import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import type { Page } from "@playwright/test";
import { decodeState, deflateCodec } from "../src/web/index.ts";
import { diskTemplates } from "../test/support/documents.ts";
import type { ViewerState } from "../src/web/index.ts";
import { controlsCovered, outsideWindow } from "./support/floating.ts";

const DESKTOP = { height: 900, width: 1440 } as const;
const PHONE = { height: 812, width: 375 } as const;
const SCHEMES = ["light", "dark"] as const;
const PREFIX = "#/run/";
/** The model whose size parameter declares a range, in `src/models/documents/sandpile.json`. */
const MODEL = "sandpile";
/** Opening the model page on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;
/** How long the address may take to follow a change: it is rewritten after a short pause. */
const ADDRESS_MS = 10_000;
/** How long to wait, after a refused entry, for an address change that a taken entry would have made. */
const REFUSAL_SETTLE_MS = 1000;
/** A seed the field takes, and the greatest seed it takes. */
const SEED = 77;
const SEED_MAX = 4_294_967_295;
/** Text the seed field does not take: not a number, negative, fractional, beyond the greatest seed. */
const REFUSED_SEEDS = ["abc", "-5", "1.5", "123456789012345678901"] as const;
/** The size the model declares as its default, and one inside its range, in `src/models/documents/sandpile.json`. */
const DEFAULT_SIZE = 24;
const TAKEN_SIZE = 40;
/** Text and numbers the size field does not take: below the least, above the greatest, not a number. */
const REFUSED_SIZES = ["0", "3", "5000", "x"] as const;
const SEED_MESSAGE = "The seed must be a whole number from 0 to 4294967295.";
const SIZE_MESSAGE = "The size must be a whole number from 4 to 128.";

/**
 * Opens a model and waits for its world.
 * @param page - The page.
 */
async function open(page: Page): Promise<void> {
  await page.setViewportSize(DESKTOP);
  await page.goto(`/#/model/${MODEL}`);
  await expect(page.locator('[data-world-ready="true"]')).toBeAttached({ timeout: OPEN_MS });
}

/**
 * The state the page's address holds.
 * @param page - The page.
 * @returns The state, or `undefined` before the address holds a run.
 */
async function stateOf(page: Page): Promise<ViewerState | undefined> {
  const { hash } = new URL(page.url());

  return hash.startsWith(PREFIX)
    ? decodeState(hash.slice(PREFIX.length), deflateCodec, diskTemplates)
    : undefined;
}

/**
 * Run in the page: how many pixels of a run button's word are cut off by the button. Page script, as text: the checks are compiled without the DOM's types.
 * @param name - The button's accessible name.
 * @returns The script.
 */
function cutOffScript(name: string): string {
  return `(() => {
    const label = document.querySelector('button[aria-label="${name}"] .mantine-Button-label');
    return label.scrollWidth - label.clientWidth;
  })()`;
}

for (const scheme of SCHEMES) {
  test(`the Play and Pause buttons hold their word whole in the ${scheme} scheme`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await open(page);
    const play = page.getByRole("button", { exact: true, name: "Play" });
    await expect(play).toBeVisible();
    expect(await page.evaluate<number>(cutOffScript("Play"))).toBeLessThanOrEqual(0);
    await play.click();
    await expect(page.getByRole("button", { exact: true, name: "Pause" })).toBeVisible();
    expect(await page.evaluate<number>(cutOffScript("Pause"))).toBeLessThanOrEqual(0);
  });
}

test("a seed the field takes reaches the address", async ({ page }) => {
  await open(page);
  const seed = page.getByRole("textbox", { name: "Seed" });
  await seed.fill(String(SEED));
  await expect.poll(async () => (await stateOf(page))?.seed, { timeout: ADDRESS_MS }).toBe(SEED);
  await expect(seed).not.toHaveAttribute("aria-invalid", "true");

  await seed.fill(String(SEED_MAX));
  await expect(seed).not.toHaveAttribute("aria-invalid", "true");
  await expect
    .poll(async () => (await stateOf(page))?.seed, { timeout: ADDRESS_MS })
    .toBe(SEED_MAX);
});

for (const text of REFUSED_SEEDS) {
  test(`the seed "${text}" is refused with a message, and the seed stays`, async ({ page }) => {
    await open(page);
    const seed = page.getByRole("textbox", { name: "Seed" });
    await seed.fill(String(SEED));
    await expect.poll(async () => (await stateOf(page))?.seed, { timeout: ADDRESS_MS }).toBe(SEED);

    await seed.fill(text);
    await expect(seed).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByRole("alert").filter({ hasText: SEED_MESSAGE })).toBeVisible();
    // The address follows a change after a short pause, so a seed taken from this text would show by now.
    await page.waitForTimeout(REFUSAL_SETTLE_MS);
    expect((await stateOf(page))?.seed).toBe(SEED);
  });
}

test("what a refused seed says on a phone covers no control and is whole in the window", async ({
  page,
}) => {
  await open(page);
  await page.setViewportSize(PHONE);
  await page.getByRole("textbox", { exact: true, name: "Seed" }).fill("none");
  const said = page.getByRole("alert").filter({ hasText: SEED_MESSAGE });
  await expect(said).toBeVisible();
  const selector = `[id="${String(await said.getAttribute("id"))}"]`;
  expect(await controlsCovered(page, selector)).toEqual([]);
  expect(await outsideWindow(page, selector)).toEqual([]);
  await page.getByRole("radiogroup", { name: "Show" }).getByText("Source", { exact: true }).click();
  await expect(page.getByRole("region", { name: "Model editor" })).toBeVisible();
});

test("rerolling the seed replaces a refused entry with the new seed", async ({ page }) => {
  await open(page);
  const seed = page.getByRole("textbox", { name: "Seed" });
  await seed.fill("abc");
  await expect(seed).toHaveAttribute("aria-invalid", "true");

  await page.getByRole("button", { name: "Reroll the seed" }).click();
  await expect(seed).not.toHaveAttribute("aria-invalid", "true");
  await expect(seed).toHaveValue(/^\d+$/u);
  await expect(page.getByText(SEED_MESSAGE)).toHaveCount(0);
});

test("a size inside the range its model declares reaches the address", async ({ page }) => {
  await open(page);
  const size = page.getByRole("textbox", { name: "size" });
  await size.fill(String(TAKEN_SIZE));
  await expect(size).not.toHaveAttribute("aria-invalid", "true");
  await expect
    .poll(async () => (await stateOf(page))?.values.size, { timeout: ADDRESS_MS })
    .toBe(TAKEN_SIZE);
});

for (const text of REFUSED_SIZES) {
  test(`the size "${text}" is refused with a message, and the world keeps its size`, async ({
    page,
  }) => {
    await open(page);
    // The address holds the run once the viewer has written it, a moment after the world is built.
    await expect
      .poll(async () => (await stateOf(page))?.values.size, { timeout: ADDRESS_MS })
      .toBe(DEFAULT_SIZE);
    const size = page.getByRole("textbox", { name: "size" });

    await size.fill(text);
    await expect(size).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByRole("alert").filter({ hasText: SIZE_MESSAGE })).toBeVisible();
    await page.waitForTimeout(REFUSAL_SETTLE_MS);
    expect((await stateOf(page))?.values.size).toBe(DEFAULT_SIZE);
  });
}

test("the command palette lists the workbench's commands before anything is typed", async ({
  page,
}) => {
  await open(page);
  await page.keyboard.press("Control+K");
  await expect(page.getByRole("textbox", { name: "Search commands and models" })).toBeFocused();
  // The palette's actions, apart from the buttons of the same names in the status bar.
  const palette = page.locator('button[data-action="true"]');
  await expect(palette.filter({ hasText: "Reset the layout" })).toBeAttached();
  await expect(palette.filter({ hasText: "Show the events" })).toBeAttached();
  await expect(palette.filter({ hasText: "Copy a link to this page" })).toBeAttached();
});

test("the keyboard shortcuts dialog lists the keys of the block editor", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Keyboard shortcuts" }).click();
  const dialog = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await expect(dialog.getByRole("heading", { name: /^Block editor/u })).toBeVisible();
  await expect(
    dialog.getByRole("cell", { name: "Undo the last change to the blocks" }),
  ).toBeVisible();
  await expect(dialog.getByRole("cell", { name: "Redo the change undone" })).toBeVisible();
  await expect(dialog.getByRole("cell", { name: "Copy the selected block" })).toBeVisible();
  await expect(dialog.getByRole("cell", { name: "Paste the copied block" })).toBeVisible();
  await expect(dialog.getByRole("cell", { name: "Search the blocks" })).toBeVisible();
});
