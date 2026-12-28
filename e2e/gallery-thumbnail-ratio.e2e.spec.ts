import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";

/** A phone and a wide desktop: the cards are drawn at a different width at each. */
const WINDOWS = [
  { height: 800, width: 375 },
  { height: 900, width: 1440 },
] as const;
/** How far a frame's height-to-width ratio may be from the one it declares, as a share of that ratio: sub-pixel rounding only, where the engine that mis-sized the frame was out by a fifth. */
const RATIO_TOLERANCE = 0.01;
/** How far a box may lie outside its frame, in pixels: a pixel's allowance for rounding. */
const EDGE_PX = 1;
/** Opening the gallery on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;

/**
 * Run in the page: one line for each card whose thumbnail frame is not the shape it declares, is not as wide as its card's content box plus the section's bleed, or holds a thumbnail that is cut off by it, or one line saying none was found.
 * It is page script, so it is written as text, outside this file's types.
 */
const measure = `(() => {
  const tolerance = ${String(RATIO_TOLERANCE)};
  const edge = ${String(EDGE_PX)};
  const problems = [];
  const cards = [...document.querySelectorAll("main a.mantine-Card-root")];
  if (cards.length === 0) problems.push("no card was found to measure");
  for (const card of cards) {
    const name = card.textContent.slice(0, 24);
    const canvas = card.querySelector("canvas");
    if (canvas === null) { problems.push(name + ": no thumbnail"); continue; }
    const frame = canvas.parentElement;
    const [across, down] = getComputedStyle(frame).aspectRatio.split("/").map((part) => Number.parseFloat(part));
    const declared = (down ?? 1) / across;
    const box = frame.getBoundingClientRect();
    const actual = box.height / box.width;
    if (Math.abs(actual - declared) / declared > tolerance) problems.push(name + ": the frame is " + box.width.toFixed(1) + " by " + box.height.toFixed(1) + " px, a ratio of " + actual.toFixed(3) + " where " + declared.toFixed(3) + " is declared");
    const outer = card.getBoundingClientRect();
    const border = Number.parseFloat(getComputedStyle(card).borderLeftWidth);
    const wide = outer.width - 2 * border;
    if (Math.abs(box.width - wide) > edge) problems.push(name + ": the frame is " + box.width.toFixed(1) + " px wide in a card " + wide.toFixed(1) + " px wide inside its border");
    const inner = canvas.getBoundingClientRect();
    if (inner.left < box.left - edge || inner.top < box.top - edge || inner.right > box.right + edge || inner.bottom > box.bottom + edge) problems.push(name + ": the thumbnail spills outside its frame");
    for (const badge of card.querySelectorAll(".mantine-Badge-label")) {
      if (badge.scrollWidth > badge.clientWidth) problems.push(name + ": the badge " + badge.textContent + " is cut to " + badge.clientWidth + " of its " + badge.scrollWidth + " px");
    }
    if (frame.scrollHeight > frame.clientHeight + edge || frame.scrollWidth > frame.clientWidth + edge) problems.push(name + ": the frame clips " + (frame.scrollHeight - frame.clientHeight) + " px of its content");
  }
  return problems;
})()`;

for (const window of WINDOWS) {
  test(`every gallery card's thumbnail frame keeps its declared shape and clips nothing at ${String(window.width)} wide`, async ({
    page,
  }) => {
    await page.setViewportSize(window);
    await page.goto("/#/");
    await expect(page.getByRole("heading", { exact: true, level: 1, name: "Models" })).toBeVisible({
      timeout: OPEN_MS,
    });
    await expect(page.locator("main canvas").first()).toBeVisible({ timeout: OPEN_MS });
    const problems: unknown = await page.evaluate(measure);
    expect(problems).toEqual([]);
  });
}
