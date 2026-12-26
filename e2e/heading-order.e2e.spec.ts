import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";
import { PANEL_LABELS } from "../app/src/workbench/dock-labels.ts";
import { DOCKS, PANELS } from "../app/src/workbench/dock-layout.ts";
import type { Dock, Panel } from "../app/src/workbench/dock-layout.ts";
import { storeLayout } from "./support/dock.ts";
import { finishExperiment } from "./support/experiment-search.ts";
import { headingProblems, watchedHeadingProblems, watchHeadings } from "./support/headings.ts";
import { pageReady } from "./support/page-ready.ts";
import { LINKED_EXAMPLE, LINKED_HEADING, ROUTE_PAGES } from "./support/route-pages.ts";
import { test } from "./support/stall-diagnostics.ts";

/** A phone, where the panels are tabs of the page and the side panel a drawer, and the two layouts of a wider window. */
const PHONE = { height: 812, width: 375 } as const;
const TABLET = { height: 768, width: 1024 } as const;
const DESKTOP = { height: 900, width: 1440 } as const;
const WIDER = [TABLET, DESKTOP] as const;
const WINDOWS = [PHONE, ...WIDER] as const;
/** Opening a page on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;
/** Opening every page, or finishing an experiment, on a loaded machine; this only guards against a hang. */
const SWEEP_MS = 240_000;
/** A model whose rule can be traced and whose space has more than two dimensions, so its slice has controls of its own. */
const BOX_MODEL = "#/model/life-cubic";
/** The panels of a model other than its source, which has no heading of its own. */
const HEADED_PANELS = PANELS.filter((panel) => panel !== "source");
/** What a phone's tab or switch calls each panel. */
const PHONE_TABS: Readonly<Record<Panel, string>> = {
  inspector: "Inspect",
  layers: "Layers",
  parameters: "Params",
  plots: "Plots",
  source: "Source",
  table: "Table",
};
/** The landmark of each dock whose panels are tabs. */
const DOCK_REGIONS = { bottom: "Bottom panel", left: "Left panel", right: "Right panel" } as const;
/** The views of the side panel that need no model, by the activity that opens each. */
const SIDE_ACTIVITIES = ["Models", "Experiments", "Settings", "Help"] as const;

/**
 * Expects no heading to have skipped a level, as the page stands and in any state it has passed through.
 * @param page - The page.
 */
async function expectOrdered(page: Page): Promise<void> {
  expect(await headingProblems(page)).toEqual([]);
  expect(await watchedHeadingProblems(page)).toEqual([]);
}

/**
 * Expects a section's heading to show.
 * @param page - The page.
 * @param name - The heading's text.
 */
async function expectHeading(page: Page, name: string): Promise<void> {
  await expect(page.getByRole("heading", { exact: true, name })).toBeVisible({ timeout: OPEN_MS });
}

/**
 * Takes the box model through every state its panels have headings in: each panel in turn, the slice's controls, a cell picked and a rule traced there.
 * @param page - The page, on the model.
 * @param show - Shows a panel, or the world where a panel stands in its place.
 */
async function expectPanelsOrdered(
  page: Page,
  show: (panel: Panel | "world") => Promise<void>,
): Promise<void> {
  await expect(page.locator('[data-world-ready="true"]')).toBeAttached({ timeout: OPEN_MS });
  await show("layers");
  await page
    .getByRole("radiogroup", { name: "View mode" })
    .getByText("Slice", { exact: true })
    .click();
  await expectHeading(page, "Slice");
  await expectOrdered(page);
  await show("world");
  await page.getByRole("img", { name: / at tick \d+$/u }).click();
  await expect(page.getByTestId("inspector-readout")).toContainText(/Cell \d+ at/u);
  await show("inspector");
  await expectHeading(page, "Trace a rule");
  await expectOrdered(page);
  await page.getByRole("button", { name: "Trace the next tick" }).click();
  await expect(page.getByRole("status", { name: "Trace" })).toContainText(/^Tick \d+ to \d+/u, {
    timeout: OPEN_MS,
  });
  await HEADED_PANELS.reduce(async (before, panel) => {
    await before;
    await show(panel);
    await expectOrdered(page);
  }, Promise.resolve());
}

/**
 * Shows a tab of a dock, or a choice of the main area's switch.
 * @param page - The page.
 * @param dock - The dock the panels are in.
 * @param panel - The panel, or the world.
 */
async function showDocked(page: Page, dock: Dock, panel: Panel | "world"): Promise<void> {
  if (dock === "main") {
    await page
      .getByRole("radiogroup", { exact: true, name: "Show" })
      .getByText(panel === "world" ? "World" : PANEL_LABELS[panel], { exact: true })
      .click();
  } else if (panel !== "world") {
    await page
      .getByRole("region", { name: DOCK_REGIONS[dock] })
      .getByRole("tab", { exact: true, name: PANEL_LABELS[panel] })
      .click();
  }
}

for (const window of WINDOWS) {
  const at = `at ${String(window.width)} wide`;

  test(`no page skips a heading level ${at}, from the first thing it draws`, async ({ page }) => {
    test.setTimeout(SWEEP_MS);
    await watchHeadings(page);
    await page.setViewportSize(window);
    await Object.values(ROUTE_PAGES)
      .flat()
      .reduce(async (before, route) => {
        await before;
        await page.goto(`/${route.hash}`);
        await pageReady(page, route.heading, OPEN_MS);
        await expectOrdered(page);
      }, Promise.resolve());
  });

  test(`no view of the side panel skips a heading level ${at}`, async ({ page }) => {
    await watchHeadings(page);
    await page.setViewportSize(window);
    await page.goto("/#/model/life");
    await pageReady(page, "Game of Life", OPEN_MS);
    if (window.width === PHONE.width) {
      await page.getByRole("button", { exact: true, name: "Open the side panel" }).click();
    }
    await SIDE_ACTIVITIES.reduce(async (before, name) => {
      await before;
      await page
        .getByRole("navigation", { name: "Activities" })
        .getByRole("button", { exact: true, name })
        .click();
      await expect(page.getByRole("region", { exact: true, name })).toBeVisible();
      if (name === "Settings") {
        await expectHeading(page, "Colour scheme");
      }
      await expectOrdered(page);
    }, Promise.resolve());
  });
}

test("no panel of a model skips a heading level on a phone, with a cell picked and a rule traced", async ({
  page,
}) => {
  await watchHeadings(page);
  await page.setViewportSize(PHONE);
  await page.goto(`/${BOX_MODEL}`);
  await expectPanelsOrdered(page, async (panel) => {
    if (panel !== "world") {
      await page.getByRole("tab", { exact: true, name: PHONE_TABS[panel] }).click();
    }
  });
});

for (const window of WIDER) {
  for (const dock of DOCKS) {
    test(`no panel docked ${dock} skips a heading level at ${String(window.width)} wide, with a cell picked and a rule traced`, async ({
      page,
    }) => {
      await watchHeadings(page);
      await storeLayout(page, {
        bottomOpen: true,
        placement: Object.fromEntries(HEADED_PANELS.map((panel) => [panel, dock])),
        rightOpen: true,
      });
      await page.setViewportSize(window);
      await page.goto(`/${BOX_MODEL}`);
      await expectPanelsOrdered(page, async (panel) => showDocked(page, dock, panel));
    });
  }
}

test("neither a saved model nor a finished experiment skips a heading level at any width", async ({
  page,
}) => {
  test.setTimeout(SWEEP_MS);
  const atEveryWidth = async (): Promise<void> =>
    WINDOWS.reduce(async (before, window) => {
      await before;
      await page.setViewportSize(window);
      await expectOrdered(page);
    }, Promise.resolve());
  await watchHeadings(page);
  await page.goto("/#/mine");
  await page.getByRole("button", { name: "Start from Game of Life" }).click({ timeout: OPEN_MS });
  await expect(page).toHaveURL(/#\/mine\/[\da-f-]+/u);
  await page.goto("/#/mine");
  await pageReady(page, "My models", OPEN_MS);
  await expect(
    page.getByRole("region", { name: "Saved" }).getByRole("heading", { level: 3 }),
  ).toHaveCount(1);
  await atEveryWidth();
  await page.goto(`/#/experiments/example/${LINKED_EXAMPLE}`);
  await pageReady(page, LINKED_HEADING, OPEN_MS);
  await finishExperiment(page);
  await atEveryWidth();
});
