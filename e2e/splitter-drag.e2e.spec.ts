import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import type { Locator, Page } from "@playwright/test";

/** A desktop window wide enough for a first visit to a model to dock the source on the right, beside the side panel and the world. */
const WINDOW = { height: 900, width: 1440 };
/** Opening the model page on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;
/** How far each drag moves its separator, in pixels: within every pane's limits from where a first visit opens it at {@link WINDOW}. */
const DRAG_PX = 80;
/** How far past a pane's least size the separator is dragged, in pixels, to show it stops there. */
const OVERSHOOT_PX = 120;
/** The pointer moves a drag is split into, so the page sees a pointer moving rather than one jump. */
const DRAG_STEPS = 10;
/** The most the pane's drawn size may differ from the size expected, in pixels: the rounding of a fractional size. */
const TOLERANCE_PX = 2;

/** One separator of the workbench: how to reach it, the pane it sizes, and how dragging it changes that pane. */
interface Separator {
  readonly name: string;
  /** Shows the separator, where the page does not show it at first. */
  readonly show?: (page: Page) => Promise<void>;
  /** The separator's grip: a pointer pressed at its centre takes the separator. */
  readonly grip: (page: Page) => Locator;
  /** The pane the separator sizes. */
  readonly pane: (page: Page) => Locator;
  /** Whether the separator lies between panes side by side, so it moves along the x axis. */
  readonly vertical: boolean;
  /** `1` when dragging right or down grows the pane, `-1` when it shrinks it. */
  readonly direction: 1 | -1;
  /** The pane's limits as the separator announces them, in pixels. */
  readonly limits: (page: Page) => Promise<Limits>;
}

/** The least and greatest size a separator allows its pane, in pixels. */
interface Limits {
  readonly min: number;
  readonly max: number;
}

/**
 * Reads a number from an attribute, failing when it is missing.
 * @param locator - The element.
 * @param name - The attribute.
 * @returns Its value as a number.
 */
async function numberAttribute(locator: Readonly<Locator>, name: string): Promise<number> {
  const value = await locator.getAttribute(name);
  if (value === null) {
    throw new Error(`no ${name} on the separator`);
  }

  return Number(value);
}

/**
 * The limits of a separator drawn by the workbench's own `Splitter`, whose keyboard control is a range input over its grip. Its value is not read: a range input rounds its value to its step from its least, so it is not the pane's size.
 * @param slider - The range input.
 * @returns Its limits.
 */
async function rangeLimits(slider: Readonly<Locator>): Promise<Limits> {
  return { max: await numberAttribute(slider, "max"), min: await numberAttribute(slider, "min") };
}

/**
 * The limits of a separator with the separator role, which announces them as ARIA values.
 * @param separator - The separator.
 * @returns Its limits.
 */
async function ariaLimits(separator: Readonly<Locator>): Promise<Limits> {
  return {
    max: await numberAttribute(separator, "aria-valuemax"),
    min: await numberAttribute(separator, "aria-valuemin"),
  };
}

const SEPARATORS: readonly Separator[] = [
  {
    // Mantine's resize handle on the side panel: its values count the activity bar, as the side panel's box does.
    direction: 1,
    grip: (page) => page.getByRole("separator", { name: "Resize the side panel" }),
    limits: async (page) =>
      ariaLimits(page.getByRole("separator", { name: "Resize the side panel" })),
    name: "side panel",
    pane: (page) => page.getByRole("navigation", { name: "Side panel" }),
    vertical: true,
  },
  {
    direction: -1,
    grip: (page) => page.getByRole("slider", { name: "Resize the right panel" }),
    limits: async (page) =>
      rangeLimits(page.getByRole("slider", { name: "Resize the right panel" })),
    name: "right panel",
    pane: (page) => page.getByRole("region", { exact: true, name: "Right panel" }),
    vertical: true,
  },
  {
    direction: -1,
    grip: (page) => page.getByRole("slider", { name: "Resize the bottom panel" }),
    limits: async (page) =>
      rangeLimits(page.getByRole("slider", { name: "Resize the bottom panel" })),
    name: "bottom panel",
    pane: (page) => page.getByRole("region", { exact: true, name: "Bottom panel" }),
    show: async (page) => {
      await page.keyboard.press("Control+J");
    },
    vertical: false,
  },
];

/**
 * Drags a separator with the mouse: pressed at its grip's centre, moved in steps and released.
 * @param page - The page.
 * @param separator - The separator.
 * @param by - How far to move it along its axis, in pixels: positive is right or down.
 */
async function drag(page: Page, separator: Separator, by: number): Promise<void> {
  const box = await separator.grip(page).boundingBox();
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
  await expect(separator.grip(page)).toBeAttached();
}

/**
 * Waits until the pane is drawn at a size, give or take the rounding of its edges.
 * @param page - The page.
 * @param separator - The separator.
 * @param size - The size expected, in pixels.
 */
async function expectDrawnAt(page: Page, separator: Separator, size: number): Promise<void> {
  await expect
    .poll(async () => Math.abs((await paneSize(page, separator)) - size))
    .toBeLessThanOrEqual(TOLERANCE_PX);
}

/**
 * The separator's limits once the page has measured the area they derive from: until then a limit can be one a pane's drawn size lies outside, as the right panel's greatest width is before the area beside the world is measured.
 * @param page - The page.
 * @param separator - The separator.
 * @returns Its limits, which hold the pane's drawn size.
 */
async function measuredLimits(page: Page, separator: Separator): Promise<Limits> {
  await expect
    .poll(async () => {
      const limits = await separator.limits(page);
      const size = await paneSize(page, separator);

      return size >= limits.min - TOLERANCE_PX && size <= limits.max + TOLERANCE_PX;
    })
    .toBe(true);

  return separator.limits(page);
}

for (const separator of SEPARATORS) {
  test(`dragging the ${separator.name}'s separator with the mouse resizes it by the distance dragged, and the size is kept`, async ({
    page,
  }) => {
    await open(page, separator);
    const limits = await measuredLimits(page, separator);
    const grown = (await paneSize(page, separator)) + DRAG_PX;
    // The drag grows the pane, so it must have room to grow by the whole distance for its size to show the drag.
    expect(grown).toBeLessThanOrEqual(limits.max);

    await drag(page, separator, DRAG_PX * separator.direction);

    await expectDrawnAt(page, separator, grown);
    await page.reload();
    await expect(
      page.getByRole("heading", { exact: true, level: 1, name: "Game of Life" }),
    ).toBeVisible({ timeout: OPEN_MS });
    await expect(separator.grip(page)).toBeAttached();
    await expectDrawnAt(page, separator, grown);
  });

  test(`dragging the ${separator.name}'s separator past its least size stops the pane at that size`, async ({
    page,
  }) => {
    await open(page, separator);
    const limits = await measuredLimits(page, separator);
    const before = await paneSize(page, separator);

    await drag(page, separator, -(before - limits.min + OVERSHOOT_PX) * separator.direction);

    await expectDrawnAt(page, separator, limits.min);
  });
}
