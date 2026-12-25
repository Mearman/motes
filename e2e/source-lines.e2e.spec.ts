import { expect } from "@playwright/test";
import { settleBox } from "./support/settle.ts";
import { test } from "./support/stall-diagnostics.ts";
import { showView, viewFrame } from "./support/views.ts";

/** The windows a first visit is likely in that have the least room for the source: laptops, a tablet held sideways and one held upright. */
const WINDOWS = [
  { height: 768, width: 1366 },
  { height: 800, width: 1280 },
  { height: 720, width: 1280 },
  { height: 820, width: 1180 },
  { height: 768, width: 1024 },
  { height: 1024, width: 768 },
] as const;
/** The least whole lines of code a first visit shows: enough for a rule of a model with the statements it holds. */
const LINES_MIN = 7;
/** Counts, in the page, the whole lines of code the view has the height for. */
const WHOLE_LINES = `(() => {
  const scroller = document.querySelector('section[aria-label="TypeScript"] .cm-scroller');
  const line = scroller.querySelector(".cm-line");
  return Math.floor(scroller.clientHeight / Number.parseFloat(getComputedStyle(line).lineHeight));
})()`;

for (const window of WINDOWS) {
  test(`a first visit at ${String(window.width)}x${String(window.height)} shows a rule's worth of the source's lines at once`, async ({
    page,
  }) => {
    await page.setViewportSize(window);
    await page.goto("/#/model/life");
    await showView(page, "TypeScript");
    await settleBox(viewFrame(page, "TypeScript"));
    expect(Number(await page.evaluate(WHOLE_LINES))).toBeGreaterThanOrEqual(LINES_MIN);
  });
}
