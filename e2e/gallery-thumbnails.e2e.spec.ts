import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import { settleColours } from "./support/settle.ts";

const SCHEMES = ["light", "dark"] as const;
/** A phone and a wide desktop: the thumbnails are drawn at a different size at each. */
const WINDOWS = [
  { height: 800, width: 375 },
  { height: 900, width: 1440 },
] as const;
/** The least share of a thumbnail that is not its commonest colour, so a lone pixel on a flat field does not pass as a picture. */
const MIN_VARIATION = 0.02;
/** The smallest side a thumbnail is drawn at on screen, in pixels, so a hairline strip does not pass as a picture. */
const MIN_SIDE_PX = 40;
/** The widest strip of the card's background that may show beside or above a thumbnail, in pixels: none, with a pixel's allowance for rounding. */
const BAND_MAX_PX = 1;
/** Opening the gallery on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;

/**
 * Run in the page: one line for each thumbnail that is a flat or near-flat picture, is drawn too small, or leaves a band of the card showing beside or above the picture, or one line saying none was found.
 * It is page script, so it is written as text, outside this file's types.
 */
const measure = `(() => {
  const variation = ${String(MIN_VARIATION)};
  const side = ${String(MIN_SIDE_PX)};
  const problems = [];
  const canvases = [...document.querySelectorAll("canvas")];
  if (canvases.length === 0) problems.push("no thumbnail was found to measure");
  for (const canvas of canvases) {
    const name = (canvas.closest("a, li, article")?.textContent ?? "a card").slice(0, 24);
    const data = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
    const counts = new Map();
    for (let i = 0; i < data.length; i += 4) {
      const key = data[i + 3] === 0 ? "clear" : data[i] + "," + data[i + 1] + "," + data[i + 2];
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const cells = canvas.width * canvas.height;
    if (1 - Math.max(...counts.values()) / cells < variation) problems.push(name + ": a flat picture, " + counts.size + " colours");
    const box = canvas.getBoundingClientRect();
    if (Math.min(box.width, box.height) < side) problems.push(name + ": drawn only " + Math.round(Math.min(box.width, box.height)) + " px across");
    const frameBox = canvas.parentElement.getBoundingClientRect();
    const band = Math.max(Math.abs(frameBox.width - box.width), Math.abs(frameBox.height - box.height));
    if (band > ${String(BAND_MAX_PX)}) problems.push(name + ": a band of " + Math.round(band) + " px between the picture and the card's edge");
  }
  return problems;
})()`;

for (const window of WINDOWS) {
  for (const scheme of SCHEMES) {
    test(`every gallery thumbnail is a picture that stands out from its card at ${String(window.width)} wide in the ${scheme} scheme`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize(window);
      await page.goto("/#/");
      await expect(
        page.getByRole("heading", { exact: true, level: 1, name: "Models" }),
      ).toBeVisible({ timeout: OPEN_MS });
      await settleColours(page);
      const problems: unknown = await page.evaluate(measure);
      expect(problems).toEqual([]);
    });
  }
}

for (const window of WINDOWS) {
  test(`every gallery card's thumbnail meets the card's top and sides at ${String(window.width)} wide`, async ({
    page,
  }) => {
    await page.setViewportSize(window);
    await page.goto("/#/");
    await expect(page.getByRole("heading", { exact: true, level: 1, name: "Models" })).toBeVisible({
      timeout: OPEN_MS,
    });
    await expect(page.locator("main canvas").first()).toBeVisible({ timeout: OPEN_MS });
    /* Each card against the frame of its thumbnail: the frame bleeds to the card's border, so nothing of the card shows above or beside it. Page script, as text: the checks are compiled without the DOM's types. */
    const bands = await page.evaluate<
      readonly string[]
    >(`[...document.querySelectorAll("main a.mantine-Card-root")].flatMap((card) => {
      const name = card.textContent.slice(0, 24);
      const canvas = card.querySelector("canvas");
      if (canvas === null) {
        return [name + ": no thumbnail"];
      }
      const outer = card.getBoundingClientRect();
      const inner = canvas.parentElement.getBoundingClientRect();
      const border = Number.parseFloat(getComputedStyle(card).borderTopWidth);
      const above = inner.top - outer.top - border;
      const left = inner.left - outer.left - border;
      const right = outer.right - inner.right - border;
      return Math.max(above, left, right) > ${String(BAND_MAX_PX)}
        ? [name + ": " + Math.round(above) + " px above, " + Math.round(left) + " px left, " + Math.round(right) + " px right"]
        : [];
    })`);
    expect(bands).toEqual([]);
  });
}
