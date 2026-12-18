import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import type { Page } from "@playwright/test";
import { decodeState, deflateCodec } from "../src/web/index.ts";
import type { ViewerState } from "../src/web/index.ts";

const DESKTOP = { height: 900, width: 1440 } as const;
const SCHEMES = ["light", "dark"] as const;
const PREFIX = "#/run/";
/** The model whose size parameter declares a range, in `src/models/documents/sandpile.json`. */
const MODEL = "sandpile";
/** Opening the model page on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;
/** How long the address may take to follow a change: it is rewritten after a short pause. */
const ADDRESS_MS = 10_000;
/** Text a number field does not take, and numbers beyond what it declares. */
const REFUSED_SEEDS = ["abc", "-5", "1.5", "123456789012345678901"] as const;
/** The size the model declares as its default, in `src/models/documents/sandpile.json`. */
const DEFAULT_SIZE = 24;
const REFUSED_SIZES = ["0", "3", "5000", "x"] as const;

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

  return hash.startsWith(PREFIX) ? decodeState(hash.slice(PREFIX.length), deflateCodec) : undefined;
}

/**
 * The width a run button's word needs beyond the width it has, which is positive when the word is cut off.
 * @param page - The page.
 * @param name - The button's accessible name.
 * @returns How many pixels of the word are cut off.
 */
async function cutOff(page: Page, name: "Pause" | "Play"): Promise<number> {
  const label = page.getByRole("button", { exact: true, name }).locator(".mantine-Button-label");
  await expect(label).toBeVisible();

  return label.evaluate((element) => element.scrollWidth - element.clientWidth);
}

for (const scheme of SCHEMES) {
  test(`the Play and Pause buttons hold their word whole in the ${scheme} scheme`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await open(page);
    expect(await cutOff(page, "Play")).toBeLessThanOrEqual(0);
    await page.getByRole("button", { exact: true, name: "Play" }).click();
    expect(await cutOff(page, "Pause")).toBeLessThanOrEqual(0);
  });
}

test("a seed that is not a whole number from 0 to 4294967295 is refused with a message, and the seed stays", async ({
  page,
}) => {
  await open(page);
  const seed = page.getByRole("textbox", { name: "Seed" });
  await seed.fill("77");
  await expect.poll(async () => (await stateOf(page))?.seed, { timeout: ADDRESS_MS }).toBe(77);
  await expect(seed).not.toHaveAttribute("aria-invalid", "true");

  for (const text of REFUSED_SEEDS) {
    await seed.fill(text);
    await expect(seed, text).toHaveAttribute("aria-invalid", "true");
    await expect(
      page.getByRole("tooltip").getByText("The seed must be a whole number from 0 to 4294967295."),
      text,
    ).toBeVisible();
    // The address follows a change after a short pause, so a seed taken from this text would show by now.
    await page.waitForTimeout(ADDRESS_MS / 10);
    expect((await stateOf(page))?.seed, text).toBe(77);
  }

  await seed.fill("4294967295");
  await expect(seed).not.toHaveAttribute("aria-invalid", "true");
  await expect
    .poll(async () => (await stateOf(page))?.seed, { timeout: ADDRESS_MS })
    .toBe(4_294_967_295);
});

test("rerolling the seed replaces a refused entry with the new seed", async ({ page }) => {
  await open(page);
  const seed = page.getByRole("textbox", { name: "Seed" });
  await seed.fill("abc");
  await expect(seed).toHaveAttribute("aria-invalid", "true");

  await page.getByRole("button", { name: "Reroll the seed" }).click();
  await expect(seed).not.toHaveAttribute("aria-invalid", "true");
  await expect(seed).toHaveValue(/^\d+$/u);
  await expect(page.getByText("The seed must be a whole number from 0 to 4294967295.")).toHaveCount(
    0,
  );
});

test("a size outside the range its model declares is refused with a message, and the world keeps its size", async ({
  page,
}) => {
  await open(page);
  const size = page.getByRole("textbox", { name: "size" });
  // The address holds the run once the viewer has written it, a moment after the world is built.
  await expect
    .poll(async () => (await stateOf(page))?.values["size"], { timeout: ADDRESS_MS })
    .toBe(DEFAULT_SIZE);
  const before = DEFAULT_SIZE;

  for (const text of REFUSED_SIZES) {
    await size.fill(text);
    await expect(size, text).toHaveAttribute("aria-invalid", "true");
    await expect(
      page.getByRole("tooltip").getByText("The size must be a whole number from 4 to 128."),
      text,
    ).toBeVisible();
    await page.waitForTimeout(ADDRESS_MS / 10);
    expect((await stateOf(page))?.values["size"], text).toBe(before);
  }

  await size.fill("40");
  await expect(size).not.toHaveAttribute("aria-invalid", "true");
  await expect
    .poll(async () => (await stateOf(page))?.values["size"], { timeout: ADDRESS_MS })
    .toBe(40);
});

test("the command palette lists the workbench's commands before anything is typed", async ({
  page,
}) => {
  await open(page);
  await page.keyboard.press("Control+K");
  await expect(page.getByRole("textbox", { name: "Search commands and models" })).toBeFocused();
  for (const command of ["Reset the layout", "Show the events", "Copy a link to this page"]) {
    await expect(page.getByRole("option", { name: command, exact: false }).first()).toBeAttached();
  }
});

test("the keyboard shortcuts dialog lists the keys of the block editor", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Keyboard shortcuts" }).click();
  const dialog = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await expect(dialog.getByRole("heading", { name: "Block editor" })).toBeVisible();
  for (const label of [
    "Undo the last change to the blocks",
    "Redo the change undone",
    "Copy the selected block",
    "Paste the copied block",
    "Search the blocks",
  ]) {
    await expect(dialog.getByRole("cell", { name: label })).toBeVisible();
  }
});
