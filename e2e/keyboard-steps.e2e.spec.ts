import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import type { Locator, Page } from "@playwright/test";
import { viewControl } from "./support/views.ts";

/** A window wide enough for a first visit to a model to show the side panel, the source on the right with the blocks and a code view side by side, and the bottom panel once it is opened. */
const WINDOW = { height: 1080, width: 1920 };
/** The window of a first visit to a model, where the parameters are in the side panel. */
const DESKTOP = { height: 900, width: 1440 };
/** Opening the model page on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;
/** How long a key that should change nothing is given to change something, in milliseconds. */
const NOTHING_MS = 500;
/** How far one arrow key moves a divider, in pixels. */
const ARROW_PX = 16;
/** How far one Page Up or Page Down moves a divider's pane, in pixels. */
const PAGE_PX = 64;
/** How far a measured position may be from the expected one, in pixels, for the rounding of a box to the device's pixels. */
const POSITION_TOLERANCE_PX = 1;

/** One divider of the model page, found by its accessible name. */
interface Divider {
  readonly name: string;
  /** The way the line runs: a vertical divider moves left and right, a horizontal one up and down. */
  readonly orientation: "horizontal" | "vertical";
}

/** Every divider the model page draws at {@link WINDOW}: all are separators of one kind, whatever draws them, so one table of keys holds for them all. */
const DIVIDERS: readonly Divider[] = [
  { name: "Resize the side panel", orientation: "vertical" },
  { name: "Resize the right panel", orientation: "vertical" },
  { name: "Resize the bottom panel", orientation: "horizontal" },
  { name: "Width of the Blocks view", orientation: "vertical" },
];

/** The keys that move a divider's line on the screen, by orientation: towards the start of the screen, then towards its end. */
const ALONG = {
  horizontal: { backward: "ArrowUp", forward: "ArrowDown" },
  vertical: { backward: "ArrowLeft", forward: "ArrowRight" },
} as const;

/** The arrow keys across a divider's line, which move nothing. */
const ACROSS = {
  horizontal: ["ArrowLeft", "ArrowRight"],
  vertical: ["ArrowUp", "ArrowDown"],
} as const;

/**
 * Opens the game of life with every divider drawn.
 * @param page - The page.
 */
async function openDividers(page: Page): Promise<void> {
  await page.setViewportSize(WINDOW);
  await page.goto("/#/model/life");
  await expect(page.locator('[data-world-ready="true"]')).toBeAttached({ timeout: OPEN_MS });
  await page.getByRole("button", { exact: true, name: "Show the bottom panel" }).click();
  await expect(viewControl(page)).toBeVisible({ timeout: OPEN_MS });
}

/**
 * Reads a number from an attribute.
 * @param locator - The element.
 * @param name - The attribute.
 * @returns Its value as a number, which is `NaN` when the attribute is missing.
 */
async function numberAttribute(locator: Readonly<Locator>, name: string): Promise<number> {
  return Number(await locator.getAttribute(name));
}

/**
 * Presses keys one after another.
 * @param page - The page.
 * @param keys - The keys, in order.
 */
async function pressAll(page: Page, keys: readonly string[]): Promise<void> {
  await keys.reduce(async (previous, key) => {
    await previous;
    await page.keyboard.press(key);
  }, Promise.resolve());
}

/**
 * Where a divider's line is on the screen, along the way it moves.
 * @param separator - The divider.
 * @param orientation - The way its line runs.
 * @returns Its left edge for a vertical divider and its top edge for a horizontal one, in pixels.
 */
async function lineAt(
  separator: Readonly<Locator>,
  orientation: Divider["orientation"],
): Promise<number> {
  const box = await separator.boundingBox();
  if (box === null) {
    throw new Error("the divider is not laid out");
  }

  return orientation === "vertical" ? box.x : box.y;
}

for (const divider of DIVIDERS) {
  test(`the divider "${divider.name}" moves its line the way an arrow points by ${String(ARROW_PX)} px, steps its pane by ${String(PAGE_PX)} px on Page Up and Page Down, and goes to its limits on Home and End`, async ({
    page,
  }) => {
    await openDividers(page);
    if (divider.name === "Width of the Blocks view") {
      // The views share the width the source has beyond their least, which a first visit leaves a few pixels of: the right panel is drawn at its widest, so the divider between the views has the travel the keys are read over.
      const right = page.getByRole("separator", { name: "Resize the right panel" });
      await right.focus();
      await page.keyboard.press("End");
      await expect
        .poll(async () => numberAttribute(right, "aria-valuenow"))
        .toBe(await numberAttribute(right, "aria-valuemax"));
    }
    const separator = page.getByRole("separator", { name: divider.name });
    const value = async (): Promise<number> => numberAttribute(separator, "aria-valuenow");
    const line = async (): Promise<number> => lineAt(separator, divider.orientation);
    const travel = async (): Promise<number> =>
      (await numberAttribute(separator, "aria-valuemax")) -
      (await numberAttribute(separator, "aria-valuemin"));
    await expect.poll(travel).toBeGreaterThan(2 * PAGE_PX);
    const least = await numberAttribute(separator, "aria-valuemin");
    const greatest = await numberAttribute(separator, "aria-valuemax");
    await separator.focus();

    // The two ends of the divider's travel on the screen: which limit is nearer the start of the screen depends on the side its pane is on.
    await page.keyboard.press("Home");
    await expect.poll(value).toBe(least);
    const atLeast = await line();
    await page.keyboard.press("End");
    await expect.poll(value).toBe(greatest);
    const atGreatest = await line();
    expect(Math.abs(atGreatest - atLeast)).toBeGreaterThan(2 * PAGE_PX);
    const leastIsFirst = atLeast < atGreatest;
    const startKey = leastIsFirst ? "Home" : "End";
    const endKey = leastIsFirst ? "End" : "Home";
    const start = Math.min(atLeast, atGreatest);
    const end = Math.max(atLeast, atGreatest);

    // An arrow along the line moves it in the arrow's direction on the screen, whichever side its pane is on.
    await page.keyboard.press(startKey);
    await expect.poll(line).toBeCloseTo(start, 0);
    await page.keyboard.press(ALONG[divider.orientation].forward);
    await expect
      .poll(async () => Math.abs((await line()) - (start + ARROW_PX)))
      .toBeLessThanOrEqual(POSITION_TOLERANCE_PX);
    await page.keyboard.press(endKey);
    await expect.poll(line).toBeCloseTo(end, 0);
    await page.keyboard.press(ALONG[divider.orientation].backward);
    await expect
      .poll(async () => Math.abs((await line()) - (end - ARROW_PX)))
      .toBeLessThanOrEqual(POSITION_TOLERANCE_PX);

    // An arrow across the line has nothing to move.
    await page.keyboard.press("Home");
    await expect.poll(value).toBe(least);
    await pressAll(page, ACROSS[divider.orientation]);
    await page.waitForTimeout(NOTHING_MS);
    expect(await value()).toBe(least);

    // Page Up grows the pane by a page and Page Down shrinks it, as the value the divider announces says.
    await page.keyboard.press("PageUp");
    await expect.poll(value).toBe(least + PAGE_PX);
    await page.keyboard.press("End");
    await expect.poll(value).toBe(greatest);
    await page.keyboard.press("PageDown");
    await expect.poll(value).toBe(greatest - PAGE_PX);
  });
}

/** One slider of a model's parameters, with the range and the steps its keys must give. */
interface SliderCase {
  /** What kind of parameter it sets, for the title. */
  readonly kind: string;
  readonly model: string;
  readonly name: string;
  readonly min: number;
  readonly max: number;
  /** How far an arrow key moves the value. */
  readonly step: number;
  /** How far Page Up and Page Down move the value. */
  readonly page: number;
  /** How near a value read from the slider's text must be to the expected one: an integer is exact, a real is kept to four significant digits. */
  readonly tolerance: number;
}

/** A slider of every kind: an integer over a wide range and one over a short range, a real from zero and one that starts above it. */
const SLIDERS: readonly SliderCase[] = [
  {
    kind: "an integer over a wide range",
    max: 256,
    min: 8,
    model: "life",
    name: "size",
    page: 25,
    step: 1,
    tolerance: 0,
  },
  {
    kind: "an integer over a short range",
    max: 6,
    min: 1,
    model: "flocking",
    name: "vision",
    page: 1,
    step: 1,
    tolerance: 0,
  },
  {
    kind: "a real from zero",
    max: 1,
    min: 0,
    model: "life",
    name: "density",
    page: 0.01,
    step: 0.001,
    tolerance: 0.0005,
  },
  {
    kind: "a real that starts above zero",
    max: 6,
    min: 0.5,
    model: "flocking",
    name: "separationDistance",
    page: 0.055,
    step: 0.0055,
    tolerance: 0.001,
  },
];

for (const slider of SLIDERS) {
  test(`the slider of ${slider.kind} (${slider.model}: ${slider.name}) takes a step of ${String(slider.step)} on the arrows and ${String(slider.page)} on Page Up and Page Down, and goes to its ends on Home and End`, async ({
    page,
  }) => {
    await page.setViewportSize(DESKTOP);
    await page.goto(`/#/model/${slider.model}`);
    await expect(page.locator('[data-world-ready="true"]')).toBeAttached({ timeout: OPEN_MS });
    const thumb = page.getByRole("slider", { exact: true, name: slider.name });
    await expect(thumb).toBeVisible({ timeout: OPEN_MS });
    const reads = async (): Promise<number> =>
      Number.parseFloat((await thumb.getAttribute("aria-valuetext")) ?? "");
    /** Waits for the slider to read a value, within the tolerance of a value kept to four digits. */
    const expectValue = async (expected: number): Promise<void> => {
      await expect
        .poll(async () => Math.abs((await reads()) - expected), {
          message: `reads ${String(expected)}`,
        })
        .toBeLessThanOrEqual(slider.tolerance);
    };
    await thumb.focus();

    await page.keyboard.press("Home");
    await expectValue(slider.min);
    // Every key that raises a value, and every key that lowers it, by the step it is named for.
    await page.keyboard.press("ArrowRight");
    await expectValue(slider.min + slider.step);
    await page.keyboard.press("ArrowUp");
    await expectValue(slider.min + 2 * slider.step);
    await page.keyboard.press("ArrowLeft");
    await expectValue(slider.min + slider.step);
    await page.keyboard.press("ArrowDown");
    await expectValue(slider.min);
    await page.keyboard.press("PageUp");
    await expectValue(slider.min + slider.page);
    await page.keyboard.press("End");
    await expectValue(slider.max);
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("PageUp");
    await page.waitForTimeout(NOTHING_MS);
    await expectValue(slider.max);
    await page.keyboard.press("ArrowLeft");
    await expectValue(slider.max - slider.step);
    await page.keyboard.press("PageDown");
    await expectValue(slider.max - slider.step - slider.page);
    // The model is not stepped by the keys a slider takes.
    await expect(page.getByTestId("metrics")).toContainText("Tick 0");
  });
}
