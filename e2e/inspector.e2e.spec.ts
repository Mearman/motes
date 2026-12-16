import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import type { Page } from "@playwright/test";

/** Opening a model page draws its first frame on a loaded machine; this only guards against a hang. */
const DRAW_MS = 60_000;
/** The windows the side panel is narrowest in, and the widest, where the inspector's rows must still hold a name beside its value. */
const WIDTHS = [
  { height: 900, width: 1440 },
  { height: 720, width: 1280 },
  { height: 768, width: 1024 },
] as const;
/** How many points along each side of the world are clicked: spread over the picture so cells with and without a boid are both read. */
const CLICKS_PER_SIDE = 5;
const HALF = 0.5;
/** The clicks along a side, as fractions of its length. */
const CLICKS = Array.from(
  { length: CLICKS_PER_SIDE },
  (_, index) => (index + HALF) / CLICKS_PER_SIDE,
);

/**
 * Run in the page: describes each row of the side panel's tables whose name's text reaches into the value beside it, or none when no row did. It is page script, so it is written as text, outside this file's types.
 */
const OVERLAPS = `(() => {
  const edge = 1;
  const panel = document.querySelector("[aria-label='Left panel']");
  return [...panel.querySelectorAll("tbody tr")].flatMap((row) => {
    const name = row.querySelector("th");
    const value = row.querySelector("td");
    if (name === null || value === null) return [];
    const range = document.createRange();
    range.selectNodeContents(name);
    const reach = Math.max(...[...range.getClientRects()].map((rect) => rect.right));
    const start = value.getBoundingClientRect().left;
    return reach > start + edge ? [name.textContent + " ends at " + reach + ", its value starts at " + start] : [];
  });
})()`;

/**
 * Opens the flocking model with its inspector shown in the side panel.
 * @param page - The page.
 */
async function openInspector(page: Page): Promise<void> {
  await page.goto("/#/model/flocking");
  await expect(page.getByRole("img", { name: / at tick \d+$/u })).toBeVisible({ timeout: DRAW_MS });
  await page
    .getByRole("region", { name: "Left panel" })
    .getByRole("tab", { name: "Inspector" })
    .click();
  await expect(page.getByRole("table").first()).toBeVisible();
}

for (const size of WIDTHS) {
  test(`the inspector's names never reach into their values at ${String(size.width)}px`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await openInspector(page);
    const overlaps: unknown = await page.evaluate(OVERLAPS);
    expect(overlaps).toEqual([]);
  });
}

test("a cell with no boid reads as empty, never as NaN, in the inspector and under the world", async ({
  page,
}) => {
  await openInspector(page);
  const world = page.getByRole("img", { name: / at tick \d+$/u });
  const sides = page.getByRole("region", { name: "Left panel" });
  const readings = await CLICKS.flatMap((down) =>
    CLICKS.map((across) => ({ across, down })),
  ).reduce<Promise<string[]>>(async (previous, { across, down }) => {
    const read = await previous;
    const box = await world.boundingBox();
    if (box === null) {
      throw new Error("the world has no box");
    }
    await page.mouse.click(box.x + box.width * across, box.y + box.height * down);

    return [...read, await sides.innerText()];
  }, Promise.resolve([]));
  for (const reading of readings) {
    expect(reading).not.toMatch(/NaN|Infinity/u);
  }
  expect(readings.some((reading) => /no boid here/iu.test(reading))).toBe(true);
});
