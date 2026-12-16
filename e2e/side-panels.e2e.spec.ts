import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import type { Page } from "@playwright/test";
import { storeLayout } from "./support/dock.ts";

/** Opening a model page draws its first frame on a loaded machine; this only guards against a hang. */
const DRAW_MS = 60_000;
/** The windows the side panel is narrower in than the first: the panel's width is what a layout decision depends on. */
const SIDE_WINDOWS = [
  { height: 720, width: 1280 },
  { height: 768, width: 1024 },
  { height: 900, width: 1440 },
] as const;
/** Ticks the run takes before its history is read: enough for every metric to have a line. */
const TICKS = 8;
const HALF = 0.5;
/** The width of a side dock where it opens: the narrowest a dock is first shown at. */
const NARROW_DOCK_PX = 288;
/** The window the run table and the plots are read in: tall enough for the stage to have room for its own plot. */
const TALL = { height: 1080, width: 1440 };

/**
 * Opens a model's page and waits until its world is drawn.
 * @param page - The page.
 * @param model - The model's id.
 */
async function openModel(page: Page, model: string): Promise<void> {
  await page.goto(`/#/model/${model}`);
  await expect(page.getByRole("img", { name: / at tick \d+$/u })).toBeVisible({ timeout: DRAW_MS });
}

/**
 * Steps the run a number of ticks.
 * @param page - The page.
 */
async function step(page: Page): Promise<void> {
  const button = page.getByRole("button", { name: "Step" });
  await Array.from({ length: TICKS }).reduce<Promise<void>>(async (previous) => {
    await previous;
    await button.click();
  }, Promise.resolve());
  await expect(page.getByTestId("metrics")).toContainText(`Tick ${String(TICKS)}`);
}

/**
 * Run in the page: for each parameter of the side panel, whether its value field sits beside its name or under it, and how many lines its name takes. It is page script, so it is written as text, outside this file's types.
 */
const PARAMETER_ROWS = `(() => {
  const panel = document.querySelector("[aria-label='Left panel']");
  const rows = [...panel.querySelectorAll("[data-parameter-label]")].map((label) => {
    const field = document.getElementById(label.htmlFor);
    const name = label.getBoundingClientRect();
    const value = field.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(label);
    const lines = new Set([...range.getClientRects()].filter((rect) => rect.width > 0).map((rect) => Math.round(rect.top))).size;
    return { layout: value.top >= name.bottom - 2 ? "stacked" : "inline", lines, name: label.textContent };
  });
  return {
    layouts: [...new Set(rows.map((row) => row.layout))],
    rows: rows.length,
    speedLimitLines: rows.find((row) => row.name === "speedLimit")?.lines,
    detail: rows.map((row) => row.name + ":" + row.layout + ":" + row.lines).join(" "),
  };
})()`;

for (const size of SIDE_WINDOWS) {
  test(`every parameter of the side panel is laid out one way, and no name breaks, at ${String(size.width)}px`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await openModel(page, "flocking");
    await expect(page.getByRole("slider", { name: "alignment" })).toBeVisible();
    const rows: unknown = await page.evaluate(PARAMETER_ROWS);
    expect(rows).toMatchObject({
      layouts: [expect.stringMatching(/^(?:inline|stacked)$/u)],
      speedLimitLines: 1,
    });
  });

  test(`the move button stays on the row of the side panel's tabs at ${String(size.width)}px`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await openModel(page, "flocking");
    const tabs = page.getByRole("region", { name: "Left panel" }).getByRole("tablist");
    const move = page.getByRole("button", { name: "Move Parameters" });
    const tabsBox = await tabs.boundingBox();
    const moveBox = await move.boundingBox();
    if (tabsBox === null || moveBox === null) {
      throw new Error("the tabs or the move button have no box");
    }
    expect(moveBox.y + moveBox.height * HALF).toBeGreaterThanOrEqual(tabsBox.y);
    expect(moveBox.y + moveBox.height * HALF).toBeLessThanOrEqual(tabsBox.y + tabsBox.height);
  });
}

/**
 * Run in the page: what the run table in the right dock shows of its export button, its column headings and its scrolling region.
 * It is page script, so it is written as text, outside this file's types.
 */
const RUN_TABLE = `(() => {
  const root = document.querySelector("[aria-label='Right panel']");
  const control = [...root.querySelectorAll("button")].find((button) => button.textContent.includes("Export") || button.getAttribute("aria-label") === "Export CSV");
  const header = control.parentElement;
  const scroller = root.querySelector("table").closest("[tabindex='0']");
  const clippedHeadings = [...root.querySelectorAll("th")].flatMap((cell) => {
    const range = document.createRange();
    range.selectNodeContents(cell);
    const reach = Math.max(...[...range.getClientRects()].map((rect) => rect.right));
    return reach > cell.getBoundingClientRect().right + 1 ? [cell.textContent] : [];
  });
  const label = control.querySelector(".mantine-Button-label");
  return {
    clippedHeadings,
    labelClipped: label !== null && label.scrollWidth > label.clientWidth,
    scrollerName: scroller === null ? "" : scroller.getAttribute("aria-label"),
    scrolls: scroller !== null && ["auto", "scroll"].includes(getComputedStyle(scroller).overflowX),
    withinHeader: control.getBoundingClientRect().right <= header.getBoundingClientRect().right + 1,
  };
})()`;

test("the run table docked right keeps its export button whole and scrolls sideways", async ({
  page,
}) => {
  await page.setViewportSize(TALL);
  await storeLayout(page, {
    placement: { table: "right" },
    rightOpen: true,
    sizes: { right: NARROW_DOCK_PX },
  });
  await openModel(page, "flocking");
  await step(page);
  const dock = page.getByRole("region", { name: "Right panel" });
  await dock.getByRole("tab", { name: "Run table" }).click();
  const button = dock.getByRole("button", { name: "Export CSV" });
  await expect(button).toBeVisible();
  const reading: unknown = await page.evaluate(RUN_TABLE);
  expect(reading).toEqual({
    clippedHeadings: [],
    labelClipped: false,
    scrollerName: "Run table values",
    scrolls: true,
    withinHeader: true,
  });
});

/**
 * Run in the page: the problems with the plots of the page, or none. There is one plot, and each series of the run table has a row of it labelled with the series' least and greatest values.
 * It is page script, so it is written as text, outside this file's types.
 */
const PLOT_PROBLEMS = `(() => {
  const problems = [];
  const figures = [...document.querySelectorAll("figure")].filter((figure) => figure.querySelector("svg polyline, svg circle"));
  if (figures.length !== 1) problems.push(figures.length + " plots are drawn");
  const table = document.querySelector("[aria-label='Right panel'] table");
  const names = [...table.querySelectorAll("thead th")].map((cell) => cell.textContent.trim());
  const body = [...table.querySelectorAll("tbody tr")].map((row) => [...row.querySelectorAll("td")].map((cell) => cell.textContent));
  const number = (text) => Number.parseFloat(text.replaceAll(",", ""));
  names.forEach((name, index) => {
    if (index === 0) return;
    const values = body.map((row) => number(row[index]));
    const row = document.querySelector("figure [data-series='" + name + "']");
    if (row === null) { problems.push("no scale for " + name); return; }
    const labels = [...row.querySelectorAll("[data-scale] > span")].map((label) => number(label.textContent));
    for (const wanted of [Math.min(...values), Math.max(...values)]) {
      if (!labels.includes(wanted)) problems.push(name + " has no label " + wanted + " among " + labels.join(", "));
    }
  });
  return problems;
})()`;

test("the plot is drawn once while Plots is open, with a scale for each series", async ({
  page,
}) => {
  await page.setViewportSize(TALL);
  await storeLayout(page, {
    active: { bottom: "plots" },
    bottomOpen: true,
    placement: { plots: "bottom", table: "right" },
    rightOpen: true,
  });
  await openModel(page, "flocking");
  await step(page);
  await page
    .getByRole("region", { name: "Right panel" })
    .getByRole("tab", { name: "Run table" })
    .click();
  const problems: unknown = await page.evaluate(PLOT_PROBLEMS);
  expect(problems).toEqual([]);
});

test("the planet's layer legend gives the numbers its colours stand for", async ({ page }) => {
  await storeLayout(page, { active: { left: "layers" } });
  await page.goto("/#/model/planet");
  const legend = page.getByRole("group", { name: "Layers" });
  await expect(legend).toBeVisible({ timeout: DRAW_MS });
  await expect(legend).not.toContainText(/Auto \((?:low|high)\)/u);
  await expect.poll(async () => legend.innerText()).toMatch(/-?\d+(?:\.\d+)?\s+-?\d+(?:\.\d+)?/u);
});
