import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";
import { encodeExperiment } from "../../app/src/experiments/codec.ts";
import { findPreset } from "../../app/src/experiments/presets.ts";

/** A search of a few runs of a few ticks on a shared machine is slow; this only guards against a hang. */
const SEARCH_MS = 120_000;
/** The runs and the ticks of each that a search shortened by {@link shortenSearch} spends: enough for a table and a best candidate. */
const SHORT_BUDGET = 4;
const SHORT_TICKS = 5;

/**
 * The fragment of an experiment link holding a worked example's experiment, written by the app's own encoder, as a link made elsewhere would carry it.
 * @param id - The worked example's id.
 * @returns The fragment, with its leading `#`.
 * @throws Error when there is no worked example by that id.
 */
export async function experimentLink(id: string): Promise<string> {
  const preset = findPreset(id);
  if (preset === undefined) {
    throw new Error(`there is no worked example ${id}`);
  }

  return `#/experiment/${await encodeExperiment(preset.experiment)}`;
}

/**
 * Runs an experiment's search to its end from its page.
 * @param page - The experiment page.
 * @param limit - How long the search may take, in milliseconds.
 */
async function runSearch(page: Page, limit = SEARCH_MS): Promise<void> {
  await page.getByRole("button", { name: "Run the search" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Done." })).toBeVisible({
    timeout: limit,
  });
  await expect(page.getByRole("region", { name: "Every run" })).toBeVisible();
}

/**
 * Runs an experiment's search and then its sensitivity analysis to their ends, so the page shows every view of a finished experiment: the table of runs, the best candidate or the Pareto front, and the analysis's charts.
 * @param page - The experiment page.
 */
export async function finishExperiment(page: Page): Promise<void> {
  await runSearch(page);
  await page.getByRole("button", { name: "Analyse sensitivity" }).click();
  await expect(page.getByRole("heading", { name: "mu* (importance)" })).toBeVisible({
    timeout: SEARCH_MS,
  });
}

/**
 * Shortens a single-objective experiment's search to a few runs of a few ticks and runs it to its end, so the page shows the table of runs and the best candidate.
 * @param page - The experiment page.
 * @param limit - How long the search may take, in milliseconds: more for a model whose workers each start Python.
 */
export async function finishShortSearch(page: Page, limit = SEARCH_MS): Promise<void> {
  await page.getByLabel("Budget").fill(String(SHORT_BUDGET));
  await page.getByLabel("Ticks per run").fill(String(SHORT_TICKS));
  await runSearch(page, limit);
  await expect(page.getByRole("region", { name: "Best so far" })).toBeVisible();
}

/**
 * Gives a Latin hypercube search a number of samples, which the command line has no flag for, and opens its command, so the page shows the warning that the command runs another search.
 * @param page - The page of an experiment with a Latin hypercube search.
 */
export async function openCommandWarning(page: Page): Promise<void> {
  await page.getByLabel("Samples", { exact: true }).fill(String(SHORT_BUDGET));
  await page.getByRole("button", { name: "The same search on the command line" }).click();
  await expect(
    page.getByRole("note").filter({ hasText: "This command runs a different search" }),
  ).toBeVisible();
}
