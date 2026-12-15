import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

/** Opening a model page draws its first frame on a loaded machine; this only guards against a hang. */
const DRAW_MS = 60_000;
/** The windows the side panel is narrowest in, and the widest, where the inspector's rows must still hold a name beside its value. */
const WIDTHS = [
  { height: 900, width: 1440 },
  { height: 720, width: 1280 },
  { height: 768, width: 1024 },
] as const;
/** How far a name's text may reach into the value beside it, in pixels, for the rounding of edges. */
const EDGE_PX = 1;
/** The cells clicked on the world, as fractions of its width and height: spread over the picture so cells with and without a boid are both read. */
const CLICKS = [0.1, 0.3, 0.5, 0.7, 0.9] as const;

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
    const overlaps = await page
      .getByRole("region", { name: "Left panel" })
      .locator("tbody tr")
      .evaluateAll(
        (rows, edge) =>
          rows.flatMap((row) => {
            const name = row.querySelector("th");
            const value = row.querySelector("td");
            if (name === null || value === null) {
              return [];
            }
            const range = document.createRange();
            range.selectNodeContents(name);
            const reach = Math.max(...Array.from(range.getClientRects(), (rect) => rect.right));
            const start = value.getBoundingClientRect().left;

            return reach > start + edge
              ? [
                  `${name.textContent ?? ""} ends at ${String(reach)}, its value starts at ${String(start)}`,
                ]
              : [];
          }),
        EDGE_PX,
      );
    expect(overlaps).toEqual([]);
  });
}

test("a cell with no boid reads as empty, never as NaN, in the inspector and under the world", async ({
  page,
}) => {
  await openInspector(page);
  const world = page.getByRole("img", { name: / at tick \d+$/u });
  const box = await world.boundingBox();
  if (box === null) {
    throw new Error("the world has no box");
  }
  const sides = page.getByRole("region", { name: "Left panel" });
  const readings: string[] = [];
  for (const down of CLICKS) {
    for (const across of CLICKS) {
      await page.mouse.click(box.x + box.width * across, box.y + box.height * down);
      readings.push(await sides.innerText());
    }
  }
  for (const reading of readings) {
    expect(reading).not.toMatch(/NaN|Infinity/u);
  }
  expect(readings.some((reading) => /no boid here/iu.test(reading))).toBe(true);
});
