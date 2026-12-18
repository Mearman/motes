import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";

const DESKTOP = { height: 900, width: 1440 } as const;
const PHONE = { height: 812, width: 375 } as const;
/** Opening a page on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;
/** The widest strip, in pixels, the worked examples' row may leave between its last card and the page's content edge: the gap between two cards. */
const ROW_SLACK_PX = 24;
/** The most a worked example's title in the side bar may space its lines, as a multiple of its font size. */
const TITLE_LEADING_MAX = 1.4;
/** The least a page's heading may be, as a multiple of its lead paragraph's size: half as large again, so the heading reads as the page's title and the lead as body text under it. */
const HEADING_OVER_LEAD_MIN = 1.5;
/** The pages that open with a heading and a lead paragraph, each with its heading. */
const TITLED_PAGES = [
  { hash: "#/", heading: "Models" },
  { hash: "#/experiments", heading: "Experiments" },
  {
    hash: "#/experiments/example/predator-prey-coexistence",
    heading: "Experiment: Predator and prey",
  },
] as const;

test("the worked examples fill the experiments page's width at 1440", async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await page.goto("/#/experiments");
  const heading = page.getByRole("heading", { level: 2, name: "Worked examples" });
  await expect(heading).toBeVisible({ timeout: OPEN_MS });
  // Page script, as text: the checks are compiled without the DOM's types. The heading is followed by the grid of the examples, and both sit in the section whose width the row should fill.
  const gap = await page.evaluate<number>(`(() => {
    const element = [...document.querySelectorAll("h2")].find((title) => title.textContent === "Worked examples");
    const cards = [...element.nextElementSibling.children].map((card) => card.getBoundingClientRect());
    return element.parentElement.getBoundingClientRect().right - Math.max(...cards.map((card) => card.right));
  })()`);
  expect(gap, "blank strip right of the last worked example").toBeLessThanOrEqual(ROW_SLACK_PX);
});

test("the side bar's worked example titles are set close, not double spaced", async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await page.goto("/#/experiments");
  const examples = page.getByRole("navigation", { name: "Worked examples" });
  await expect(examples).toBeVisible({ timeout: OPEN_MS });
  // The distance between the tops of a title's drawn lines, as a multiple of its type size: the line boxes the engine draws, which a surrounding block's taller line can space wider than the title's own line height. Page script, as text: the checks are compiled without the DOM's types.
  const leading = await page.evaluate<readonly number[]>(`
    [...document.querySelectorAll('nav[aria-label="Worked examples"] .mantine-NavLink-label')].flatMap((label) => {
      const range = document.createRange();
      range.selectNodeContents(label);
      const tops = [...new Set([...range.getClientRects()].map((rect) => Math.round(rect.top)))].sort((a, b) => a - b);
      const size = Number.parseFloat(getComputedStyle(label).fontSize);
      return tops.slice(1).map((top, index) => (top - tops[index]) / size);
    })`);
  expect(leading.length, "titles that wrap to a second line").toBeGreaterThan(0);
  expect(leading.filter((share) => share > TITLE_LEADING_MAX)).toEqual([]);
});

for (const window of [PHONE, DESKTOP]) {
  for (const titled of TITLED_PAGES) {
    test(`the lead paragraph of ${titled.hash} is body text, and its heading clearly larger, at ${String(window.width)} wide`, async ({
      page,
    }) => {
      await page.setViewportSize(window);
      await page.goto(`/${titled.hash}`);
      const heading = page.getByRole("heading", { exact: true, level: 1, name: titled.heading });
      await expect(heading).toBeVisible({ timeout: OPEN_MS });
      // The lead paragraph is the first paragraph after the heading in the page's order. Page script, as text: the checks are compiled without the DOM's types.
      const sizes = await page.evaluate<{
        readonly body: number;
        readonly heading: number;
        readonly lead: number;
      }>(`(() => {
        const heading = document.querySelector("h1");
        const lead = [...document.querySelectorAll("p")].find((paragraph) => heading.compareDocumentPosition(paragraph) & Node.DOCUMENT_POSITION_FOLLOWING);
        const size = (element) => Number.parseFloat(getComputedStyle(element).fontSize);
        return { body: size(document.body), heading: size(heading), lead: size(lead) };
      })()`);
      expect(sizes.lead, "the lead is body text").toBeLessThanOrEqual(sizes.body);
      expect(sizes.heading / sizes.lead, "the heading over the lead").toBeGreaterThanOrEqual(
        HEADING_OVER_LEAD_MIN,
      );
    });
  }
}

test("the log picker of an experiment is a themed control, not the engine's own file input", async ({
  page,
}) => {
  await page.setViewportSize(DESKTOP);
  await page.goto("/#/experiments/model/life");
  const picker = page.getByLabel(/Resume from a log/u);
  await expect(picker).toBeAttached({ timeout: OPEN_MS });
  // The engine's file input draws its own button and words ("Choose Files", "No file chosen", "no files selected"), which differ by engine and ignore the theme.
  const native =
    await page.evaluate<number>(`[...document.querySelectorAll("input[type=file]")].filter((input) => {
    const box = input.getBoundingClientRect();
    return box.width > 1 && box.height > 1 && getComputedStyle(input).visibility !== "hidden";
  }).length`);
  expect(native, "file inputs drawn by the engine").toBe(0);
  // The analysis view's merge picker is the same control, so its placeholder matches too; the first is the search's.
  await expect(page.getByText("No log chosen").first()).toBeVisible();
});
