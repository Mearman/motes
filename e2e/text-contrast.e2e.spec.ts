import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import { CODE_HEADINGS, codeLink } from "./support/code-links.ts";
import { storeLayout } from "./support/dock.ts";
import {
  experimentLink,
  finishExperiment,
  finishShortSearch,
  openCommandWarning,
} from "./support/experiment-search.ts";
import { textProblems } from "./support/page-contrast.ts";
import { settleColours } from "./support/settle.ts";
import { pageReady } from "./support/page-ready.ts";

const SCHEMES = ["light", "dark"] as const;
/** The window the desktop workbench is read in, with its rail, side panel, world, plots and source all drawn. */
const WINDOW = { height: 800, width: 1280 };
/** Opening the model page on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;

/** The pages of a model written as code, opened before Run: the source panel with no blocks and the line saying why, and the stage and the panels drawn from a world each saying why they are empty. */
const CODE_PAGES = [
  { heading: CODE_HEADINGS.typescript, link: await codeLink("typescript") },
  { heading: CODE_HEADINGS.python, link: await codeLink("python") },
] as const;

for (const scheme of SCHEMES) {
  for (const { heading, link } of CODE_PAGES) {
    test(`every run of text and every icon on the page of a ${heading.toLowerCase()} contrasts with its background in the ${scheme} scheme`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize(WINDOW);
      await storeLayout(page, {
        active: { bottom: "plots" },
        bottomOpen: true,
        placement: { source: "right" },
        rightOpen: true,
      });
      await page.goto(`/${link}`);
      await expect(page.getByText(/^No blocks: /u)).toBeVisible({ timeout: OPEN_MS });
      await expect(page.getByText(/^Nothing to show/u).first()).toBeVisible();
      await settleColours(page);
      expect(await textProblems(page)).toEqual([]);
    });
  }
}

for (const scheme of SCHEMES) {
  test(`every run of text and every icon on the model page contrasts with its background in the ${scheme} scheme`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize(WINDOW);
    // The plots' series labels are drawn in the bottom panel, and the source beside the world.
    await storeLayout(page, {
      active: { bottom: "plots" },
      bottomOpen: true,
      placement: { source: "right" },
      rightOpen: true,
    });
    await page.goto("/#/model/sandpile");
    await expect(page.getByRole("button", { name: "Step" })).toBeEnabled({ timeout: OPEN_MS });
    await expect(page.locator("[data-series]").first()).toBeVisible({ timeout: OPEN_MS });
    await settleColours(page);
    expect(await textProblems(page)).toEqual([]);
  });
}

/** A model with a layer of cells, two of agents and a series for each, so every kind of switch has something to hide. */
const SWITCHED_MODEL = "predator-prey";

for (const scheme of SCHEMES) {
  test(`every run of text and every icon on the model page contrasts with its background with every layer and series switched off in the ${scheme} scheme`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize(WINDOW);
    await storeLayout(page, {
      active: { bottom: "plots", left: "layers" },
      bottomOpen: true,
      rightOpen: true,
    });
    await page.goto(`/#/model/${SWITCHED_MODEL}`);
    await expect(page.locator("[data-series]").first()).toBeVisible({ timeout: OPEN_MS });
    const layers = page.getByRole("group", { exact: true, name: "Layers" }).getByRole("checkbox");
    const series = page.locator("figcaption").getByRole("button");
    expect(await layers.count()).toBeGreaterThan(1);
    expect(await series.count()).toBeGreaterThan(1);
    await (
      await layers.all()
    ).reduce(async (previous, layer) => {
      await previous;
      await layer.uncheck({ timeout: OPEN_MS });
    }, Promise.resolve());
    await (
      await series.all()
    ).reduce(async (previous, one) => {
      await previous;
      await one.click();
      await expect(one).toHaveAttribute("aria-pressed", "false");
    }, Promise.resolve());
    await settleColours(page);
    expect(await textProblems(page)).toEqual([]);
  });
}

/**
 * Finishes a worked example and opens its command, which warns that it leaves some of the experiment's settings out.
 * @param page - The experiment page.
 */
async function finishAndOpenCommand(page: Page): Promise<void> {
  await finishExperiment(page);
  await openCommandWarning(page);
}

/** The experiment pages in the states a search leaves them in: the views of a finished search and analysis (the table of runs, the Pareto front of two objectives, the analysis's charts and the warning over a command that runs another search), and the best candidate of one objective. */
const FINISHED_EXPERIMENTS = [
  {
    finish: finishAndOpenCommand,
    heading: "Experiment: Predator and prey",
    link: await experimentLink("predator-prey-coexistence"),
    name: "an experiment link with its search and sensitivity analysis finished",
  },
  {
    finish: finishShortSearch,
    heading: "Experiment: Game of Life",
    link: "#/experiments/model/life",
    name: "a new experiment with a short search finished",
  },
] as const;

for (const scheme of SCHEMES) {
  for (const { finish, heading, link, name } of FINISHED_EXPERIMENTS) {
    test(`every run of text and every icon on the page of ${name} contrasts with its background in the ${scheme} scheme`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize(WINDOW);
      await page.goto(`/${link}`);
      await pageReady(page, heading, OPEN_MS);
      await finish(page);
      await settleColours(page);
      expect(await textProblems(page)).toEqual([]);
    });
  }
}
