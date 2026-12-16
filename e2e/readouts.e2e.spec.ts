import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";

const DESKTOP = { height: 900, width: 1440 } as const;
/** Opening a model on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;
/** How far, in pixels, a swatch's width and height may differ and it still be square. */
const SQUARE_TOLERANCE_PX = 1;

test("the stage's plot says it waits for the first tick at tick 0, and draws a line once the model has stepped", async ({
  page,
}) => {
  await page.setViewportSize(DESKTOP);
  await page.goto("/#/model/life");
  const pane = page.getByRole("region", { name: "Model pane" });
  const plot = pane.locator("figure");
  await expect(plot).toBeVisible({ timeout: OPEN_MS });
  // At tick 0 a series has one sample, which is no line: the plot says so rather than drawing a lone dot.
  await expect(plot.locator("circle")).toHaveCount(0);
  await expect(plot.getByText("Waiting for the first tick").first()).toBeVisible();
  await page
    .getByRole("toolbar", { name: "Run controls" })
    .getByRole("button", { name: "Step" })
    .click();
  await expect(page.getByTestId("metrics")).toContainText(/Tick [1-9]/u);
  await expect(plot.locator("polyline").first()).toBeAttached();
  await expect(plot.getByText("Waiting for the first tick")).toHaveCount(0);
});

for (const scheme of ["light", "dark"] as const) {
  test(`a layer of two values is told in the legend as a swatch for each value, not as a bar, in the ${scheme} scheme`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize(DESKTOP);
    await page.goto("/#/model/life-hypercubic");
    await expect(page.locator('[data-world-ready="true"]')).toBeAttached({ timeout: OPEN_MS });
    await page.getByRole("tab", { name: "Layers" }).click();
    const layers = page.getByRole("group", { name: "Layers" });
    await expect(layers).toBeVisible();
    /* A gradient drawn wider than tall reads as a bar, which for two values looks like a half-filled progress bar. Page script, as text: the checks are compiled without the DOM's types. */
    const bars = await page.evaluate<number>(`
      [...document.querySelector('[role=group][aria-label="Layers"]').querySelectorAll("[style*='gradient']")]
        .map((element) => element.getBoundingClientRect())
        .filter((box) => box.width > box.height * 2).length`);
    expect(bars, "colour bars in the legend of a layer of two values").toBe(0);
    const legend = page.getByRole("list", { name: "Alive colours" });
    await expect(legend).toBeVisible();
    const swatches = await page.evaluate<
      readonly { readonly height: number; readonly text: string; readonly width: number }[]
    >(`[...document.querySelectorAll('[aria-label="Alive colours"] > li')].map((item) => {
        const swatch = item.querySelector("[data-swatch]");
        const box = swatch === null ? { height: 0, width: 0 } : swatch.getBoundingClientRect();
        return { height: box.height, text: item.textContent.trim(), width: box.width };
      })`);
    expect(swatches.map((swatch) => swatch.text)).toEqual(["0", "1"]);
    expect(
      swatches.filter(
        (swatch) =>
          swatch.width === 0 || Math.abs(swatch.width - swatch.height) > SQUARE_TOLERANCE_PX,
      ),
    ).toEqual([]);
  });
}
