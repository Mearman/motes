import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import type { Locator, Page } from "@playwright/test";

/** A desktop window wide enough for a first visit to a model to dock the source on the right, beside the side panel and the world. */
const WINDOW = { height: 900, width: 1440 };
/** Opening the model page on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;
/** How far one arrow key press moves a separator, in pixels: the `KEY_STEP` of `app/src/workbench/splitter-keys.ts`. */
const KEY_STEP_PX = 16;
/** How far a drag moves a separator off the size a first visit opens it at, in pixels: less than a key step, so it does not return to a size an arrow key step from the least size would reach. */
const OFFSET_PX = 5;
/** The most the pane's drawn size may differ from the value its separator holds, in pixels: the rounding of a fractional size. */
const TOLERANCE_PX = 1;
/** The pointer moves a drag is split into, so the page sees a pointer moving rather than one jump. */
const DRAG_STEPS = 4;

/** A separator drawn by the workbench's own `Splitter`, whose `aria-valuenow` is the size of the pane it sets. */
interface Separator {
  readonly name: string;
  readonly handle: (page: Page) => Locator;
  /** The pane the separator sizes. */
  readonly pane: (page: Page) => Locator;
  /** Shows the separator, where the page does not show it at first. */
  readonly show?: (page: Page) => Promise<void>;
  /** Whether the separator lies between panes side by side, so it moves along the x axis. */
  readonly vertical: boolean;
  /** `1` when dragging right or down grows the pane, `-1` when it shrinks it. */
  readonly direction: 1 | -1;
}

const SEPARATORS: readonly Separator[] = [
  {
    direction: -1,
    name: "right panel",
    pane: (page) => page.getByRole("region", { exact: true, name: "Right panel" }),
    handle: (page) => page.getByRole("separator", { name: "Resize the right panel" }),
    vertical: true,
  },
  {
    direction: -1,
    name: "bottom panel",
    pane: (page) => page.getByRole("region", { exact: true, name: "Bottom panel" }),
    show: async (page) => {
      await page.keyboard.press("Control+J");
    },
    handle: (page) => page.getByRole("separator", { name: "Resize the bottom panel" }),
    vertical: false,
  },
];

/**
 * Opens a model at the desktop width, with the separator shown.
 * @param page - The page.
 * @param separator - The separator.
 */
async function open(page: Page, separator: Separator): Promise<void> {
  await page.setViewportSize(WINDOW);
  await page.goto("/#/model/life");
  await expect(
    page.getByRole("heading", { exact: true, level: 1, name: "Game of Life" }),
  ).toBeVisible({ timeout: OPEN_MS });
  await separator.show?.(page);
  await expect(separator.handle(page)).toBeAttached();
}

/**
 * The pane's drawn size along the separator's axis.
 * @param page - The page.
 * @param separator - The separator.
 * @returns Its width for a vertical separator, its height for a horizontal one, in pixels.
 */
async function paneSize(page: Page, separator: Separator): Promise<number> {
  const box = await separator.pane(page).boundingBox();
  if (box === null) {
    throw new Error(`the ${separator.name} is not laid out`);
  }

  return separator.vertical ? box.width : box.height;
}

/**
 * The size the separator holds: its `aria-valuenow`, which a screen reader announces as the separator's value.
 * @param page - The page.
 * @param separator - The separator.
 * @returns The value, in pixels.
 */
async function held(page: Page, separator: Separator): Promise<number> {
  return Number(await separator.handle(page).getAttribute("aria-valuenow"));
}

/**
 * The size the separator announces in words, from its `aria-valuetext`, which reads "<size> pixels".
 * @param page - The page.
 * @param separator - The separator.
 * @returns The size, in pixels.
 */
async function announced(page: Page, separator: Separator): Promise<number> {
  const text = await separator.handle(page).getAttribute("aria-valuetext");
  const match = /^(\d+) pixels$/u.exec(text ?? "");
  if (match?.[1] === undefined) {
    throw new Error(`the ${separator.name} announces "${text ?? "nothing"}", not a size in pixels`);
  }

  return Number(match[1]);
}

/**
 * Waits until the separator holds the pane's drawn size, give or take the rounding of its edges.
 * @param page - The page.
 * @param separator - The separator.
 */
async function expectHoldsDrawnSize(page: Page, separator: Separator): Promise<void> {
  await expect
    .poll(async () => Math.abs((await held(page, separator)) - (await paneSize(page, separator))))
    .toBeLessThanOrEqual(TOLERANCE_PX);
}

/**
 * Drags a separator with the mouse by a distance along its axis.
 * @param page - The page.
 * @param separator - The separator.
 * @param by - How far to move it, in pixels: positive is right or down.
 */
async function drag(page: Page, separator: Separator, by: number): Promise<void> {
  const box = await separator.handle(page).boundingBox();
  if (box === null) {
    throw new Error(`the ${separator.name}'s separator is not laid out`);
  }
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(separator.vertical ? x + by : x, separator.vertical ? y : y + by, {
    steps: DRAG_STEPS,
  });
  await page.mouse.up();
}

for (const separator of SEPARATORS) {
  test(`the ${separator.name}'s separator holds the pane's drawn size, and announces the same size in words`, async ({
    page,
  }) => {
    await open(page, separator);

    await expectHoldsDrawnSize(page, separator);
    expect(await announced(page, separator)).toBe(await held(page, separator));
  });
}

/**
 * The arrow keys that grow and shrink a separator's pane: an arrow moves the line the way it points, so a pane grows when the line moves away from it.
 * @param separator - The separator.
 * @returns The key that grows the pane and the key that shrinks it.
 */
function arrowsOf(separator: Separator): { readonly grow: string; readonly shrink: string } {
  const keys = separator.vertical
    ? { backward: "ArrowLeft", forward: "ArrowRight" }
    : { backward: "ArrowUp", forward: "ArrowDown" };

  return separator.direction === 1
    ? { grow: keys.forward, shrink: keys.backward }
    : { grow: keys.backward, shrink: keys.forward };
}

for (const separator of SEPARATORS) {
  // A first visit's size and one a short drag away are not both on the grid a step from the least size makes.
  for (const offset of [0, OFFSET_PX]) {
    test(`one arrow key press moves the ${separator.name} by one step from its size ${offset === 0 ? "on a first visit" : `after a drag of ${String(offset)} px`}`, async ({
      page,
    }) => {
      await open(page, separator);
      await expectHoldsDrawnSize(page, separator);
      if (offset !== 0) {
        await drag(page, separator, offset * separator.direction);
      }
      await expectHoldsDrawnSize(page, separator);
      const before = await held(page, separator);
      await separator.handle(page).focus();

      await page.keyboard.press(arrowsOf(separator).grow);
      await expect.poll(async () => held(page, separator)).toBe(before + KEY_STEP_PX);
      await expectHoldsDrawnSize(page, separator);
      expect(await announced(page, separator)).toBe(before + KEY_STEP_PX);

      await page.keyboard.press(arrowsOf(separator).shrink);
      await expect.poll(async () => held(page, separator)).toBe(before);
      await expectHoldsDrawnSize(page, separator);
    });
  }
}
