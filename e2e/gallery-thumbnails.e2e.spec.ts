import { expect, test } from "@playwright/test";
import { settleColours } from "./support/settle.ts";

const SCHEMES = ["light", "dark"] as const;
/** A phone and a wide desktop: the thumbnails are drawn at a different size at each. */
const WINDOWS = [
  { height: 800, width: 375 },
  { height: 900, width: 1440 },
] as const;
/** The least contrast of a thumbnail's edge against the card strip it sits on: WCAG 2.2 SC 1.4.11 Non-text Contrast. */
const NON_TEXT_MIN = 3;
/** The least share of a thumbnail that is not its commonest colour, so a lone pixel on a flat field does not pass as a picture. */
const MIN_VARIATION = 0.02;
/** The smallest side a thumbnail is drawn at on screen, in pixels, so a hairline strip does not pass as a picture. */
const MIN_SIDE_PX = 40;
/** The widest strip of the card's background that may show beside or above a thumbnail, in pixels: none, with a pixel's allowance for rounding. */
const BAND_MAX_PX = 1;
/** Opening the gallery on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;

/**
 * Run in the page: one line for each thumbnail that is a flat or near-flat picture, is drawn too small, is drawn out of shape or has an edge that does not stand out from the strip it sits on, or one line saying none was found.
 * It is page script, so it is written as text, outside this file's types.
 */
const measure = `(() => {
  const least = ${String(NON_TEXT_MIN)};
  const variation = ${String(MIN_VARIATION)};
  const side = ${String(MIN_SIDE_PX)};
  const pixel = document.createElement("canvas");
  pixel.width = 1; pixel.height = 1;
  const context = pixel.getContext("2d", { willReadFrequently: true });
  const rgb = (css) => { context.clearRect(0, 0, 1, 1); context.fillStyle = css; context.fillRect(0, 0, 1, 1); return [...context.getImageData(0, 0, 1, 1).data.subarray(0, 3)]; };
  const channel = (value) => { const c = value / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const luminance = ([r, g, b]) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
  const ratio = (a, b) => { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
  const problems = [];
  const canvases = [...document.querySelectorAll("canvas")];
  if (canvases.length === 0) problems.push("no thumbnail was found to measure");
  for (const canvas of canvases) {
    const name = (canvas.closest("a, li, article")?.textContent ?? "a card").slice(0, 24);
    const frame = rgb(getComputedStyle(canvas.parentElement).backgroundColor);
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
    if (Math.abs(box.width / box.height - canvas.width / canvas.height) > 0.02) problems.push(name + ": drawn " + Math.round(box.width) + " by " + Math.round(box.height) + " for a picture " + canvas.width + " by " + canvas.height);
    const frameBox = canvas.parentElement.getBoundingClientRect();
    const band = Math.max(Math.abs(frameBox.width - box.width), Math.abs(frameBox.height - box.height));
    if (band > ${String(BAND_MAX_PX)}) problems.push(name + ": a band of " + Math.round(band) + " px between the picture and the card's edge");
    const style = getComputedStyle(canvas);
    const edge = parseFloat(style.outlineWidth) > 0 && style.outlineStyle !== "none" ? ratio(rgb(style.outlineColor), frame) : 0;
    if (edge < least) problems.push(name + ": its edge is only " + edge.toFixed(2) + " against the card");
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
