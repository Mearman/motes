import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";
import { createModelWorld, createSearch, listModels } from "@mearman/motes-wasm";
import { decodeExperiment } from "../app/src/experiments/codec.ts";
import { searchOptions } from "../app/src/experiments/experiment.ts";
import type { Experiment } from "../app/src/experiments/experiment.ts";
import { printTypeScript } from "../src/document/index.ts";
import { fnv1a64 } from "../src/web/index.ts";
import { diskTemplates } from "../test/support/documents.ts";
import { CODE_HEADINGS, CODE_SOURCES, codeLink, ownExperimentLink } from "./support/code-links.ts";
import { finishShortSearch } from "./support/experiment-search.ts";
import { shownDigest, stateOf } from "./support/life-editing.ts";
import { PYTHON_START_MS } from "./support/python-budget.ts";
import { settleColours } from "./support/settle.ts";
import { test } from "./support/stall-diagnostics.ts";

const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
/** Opening a page and building a world on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;
/** The registered model every program here reproduces, so its runs in Node are the reference. */
const LIFE = "life";
/** The title of the user's own model. */
const OWN_TITLE = "Life in the wind";
/** How many times the longest test waits for the code's language to start: in the worker the page reads the model with, in the one that runs the search, and once more for the rest of the test. */
const STARTS = 3;
/** The fragment of an experiment's link. */
const EXPERIMENT_HASH = /^#\/experiment\/(?<state>\d+\.[\w.-]+)$/u;

/**
 * The experiment a page's address holds, read with the app's own decoder.
 * @param page - The experiment page.
 * @returns The experiment.
 */
async function experimentOf(page: Page): Promise<Experiment> {
  const state = EXPERIMENT_HASH.exec(new URL(page.url()).hash)?.groups?.state;
  if (state === undefined) {
    throw new Error(`the address ${page.url()} holds no experiment`);
  }

  return decodeExperiment(state);
}

/**
 * Checks the finished search's log against the same search on the registered model, performed one batch after another in Node: the candidates, seeds and metrics are the same, whoever ran the model.
 * @param page - The experiment page, its search finished.
 */
async function logIsTheLibrarys(page: Page): Promise<void> {
  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download the log (JSON lines)" }).click();
  const rows: unknown[] = readFileSync(await (await downloading).path(), "utf8")
    .trimEnd()
    .split("\n")
    .map((line): unknown => JSON.parse(line));
  const library = listModels().find(({ id }) => id === LIFE);
  if (library === undefined) {
    throw new Error("the engine registers the Game of Life");
  }
  using search = createSearch(
    searchOptions({ ...(await experimentOf(page)), model: LIFE }, library),
  );
  while (!search.done) {
    search.runBatch();
  }
  expect(rows).toMatchObject(
    search.outcome().log.map((record) => ({
      candidate: record.candidate.id,
      metrics: record.metrics,
      parameters: record.candidate.values,
      seed: record.seed,
    })),
  );
}

test("a model of the user's own is searched from its Parameters tab as the library's is, and a run's link opens the model that ran", async ({
  page,
}) => {
  const life = await diskTemplates(LIFE);
  if (life === undefined) {
    throw new Error("the Game of Life has a template");
  }
  const source = printTypeScript({ ...life, name: "windy-life", title: OWN_TITLE }).text;
  await page.goto(`/${await codeLink("typescript", { source })}`);
  await shownDigest(page);
  await page.getByRole("link", { name: "Search them in an experiment" }).click();
  await expect(
    page.getByRole("heading", { exact: true, level: 1, name: `Experiment: ${OWN_TITLE}` }),
  ).toBeVisible({ timeout: OPEN_MS });
  // The command line searches the library's models by name, so it has no command for this one.
  await expect(
    page.getByRole("button", { name: "The same search on the command line" }),
  ).toHaveCount(0);
  await finishShortSearch(page);
  await logIsTheLibrarys(page);

  // The link reruns the experiment in a page that has nothing else to go by.
  await page.reload();
  await expect(page.getByLabel("Budget")).toHaveValue("4", { timeout: OPEN_MS });
  await finishShortSearch(page);
  await page.getByRole("link", { name: "Open run 0/0 in the viewer" }).click();
  await expect(page.getByRole("heading", { exact: true, level: 1, name: OWN_TITLE })).toBeVisible({
    timeout: OPEN_MS,
  });
  const { model, seed, tick, values } = await stateOf(page.url());
  // The run opens the code as it was written, in the three views its page shows.
  expect(model).toEqual({ kind: "source", source });
  await expect(page.getByTestId("metrics")).toContainText(`Tick ${String(tick)}`, {
    timeout: OPEN_MS,
  });
  using world = createModelWorld(LIFE, values, seed);
  world.run(tick);
  expect(await shownDigest(page)).toBe(fnv1a64(world.serialise()));
});

for (const language of ["typescript", "python"] as const) {
  test(`an experiment on ${language} outside the dialect runs the link's code only once it is allowed, and searches it as the library's model`, async ({
    page,
  }) => {
    const start = language === "python" ? PYTHON_START_MS : OPEN_MS;
    test.setTimeout(start * STARTS);
    await page.goto(`/${await ownExperimentLink(language)}`);
    await expect(
      page.getByRole("heading", {
        exact: true,
        level: 1,
        name: "An experiment on a model written as code",
      }),
    ).toBeVisible({ timeout: OPEN_MS });
    // The question shows the whole of the code and nothing it could only know by running it.
    const code = page.getByRole("region", { name: "The model's code" });
    expect((await code.textContent())?.trim()).toBe(CODE_SOURCES[language].trim());
    await expect(page.getByRole("button", { name: "Run the search" })).toHaveCount(0);
    await settleColours(page);
    const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
    expect(results.violations.map((violation) => `${violation.id}: ${violation.help}`)).toEqual([]);

    await page.getByRole("button", { name: "Run the code" }).click();
    await expect(
      page.getByRole("heading", { exact: true, level: 1, name: "Experiment: Game of Life" }),
    ).toBeVisible({ timeout: start });
    await page.getByLabel("Workers").fill("1");
    await finishShortSearch(page, start);
    await logIsTheLibrarys(page);
    await page.getByRole("link", { name: "Open run 0/0 in the viewer" }).click();
    await expect(
      page.getByRole("heading", { exact: true, level: 1, name: CODE_HEADINGS[language] }),
    ).toBeVisible({ timeout: OPEN_MS });
    expect((await stateOf(page.url())).model).toEqual({
      kind: "source",
      source: CODE_SOURCES[language],
    });
  });
}
