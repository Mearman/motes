import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";
import type { ParameterValue, Values } from "@mearman/motes-wasm";
import {
  readShapeDigests,
  SHAPE_SEED,
  SHAPE_TICKS,
  shapeChanges,
} from "../test/support/shape-changes.ts";
import { test } from "./support/stall-diagnostics.ts";

/** Opening a model page on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;

/**
 * The key of a run in {@link DIGESTS}.
 * @param model - The model's id.
 * @param values - Values over its defaults.
 * @param ticks - The ticks stepped.
 * @returns The key.
 */
function runKey(model: string, values: Values, ticks: number): string {
  return JSON.stringify([model, values, ticks]);
}

/** The command line's digests of the rebuilt worlds (`motes digest`), by model, values and ticks. */
const DIGESTS = new Map(
  readShapeDigests().map(({ digest, model, ticks, values }) => [
    runKey(model, values, ticks),
    digest,
  ]),
);

/**
 * The digest `motes digest` printed for a registered model built with some values at the viewer's seed and stepped some ticks.
 * @param model - The model's id.
 * @param values - Values over its defaults.
 * @param ticks - The ticks stepped.
 * @returns The digest.
 * @throws Error when the command line's file has no such run, which `test/shape-changes.unit.test.ts` rules out.
 */
function cliDigest(model: string, values: Values, ticks: number): string {
  const digest = DIGESTS.get(runKey(model, values, ticks));
  if (digest === undefined) {
    throw new Error(`the command line wrote no digest of ${runKey(model, values, ticks)}`);
  }

  return digest;
}

/**
 * Enters a value in a parameter's field of the parameters panel.
 * @param page - The model's page.
 * @param parameter - The parameter's name.
 * @param value - The value.
 * @throws TypeError for a choice, whose control this check does not drive yet: a choice that changes the space must be given one here rather than pass unchecked.
 */
async function enter(page: Page, parameter: string, value: ParameterValue): Promise<void> {
  if (typeof value !== "number") {
    throw new TypeError(
      `${parameter} changes the space at the choice ${value}, which this check cannot choose yet`,
    );
  }
  const field = page.getByRole("textbox", { exact: true, name: parameter });
  await field.fill(String(value));
  await field.press("Enter");
  await expect(field).not.toHaveAttribute("aria-invalid", "true");
}

/**
 * Checks that the world the viewer rebuilt runs as the command line runs it: it shows the digest `motes digest` printed of the new world at tick 0, steps to {@link SHAPE_TICKS} with the command line's digest there, and says nothing stopped it.
 * @param page - The model's page.
 * @param model - The model's id.
 * @param values - The values the panel now holds, over the defaults.
 */
async function expectRuns(page: Page, model: string, values: Values): Promise<void> {
  // The command line's digests are of worlds at the viewer's own seed, which a rebuild keeps.
  await expect(page.getByRole("textbox", { exact: true, name: "Seed" })).toHaveValue(
    String(SHAPE_SEED),
  );
  const digest = page.getByRole("status", { name: "Digest" });
  const metrics = page.getByTestId("metrics");
  // The rebuild waits for the panel's changes to settle, so the steps are taken once the new world is shown.
  await expect(digest).toHaveText(cliDigest(model, values, 0));
  // One step after another, each shown before the next is taken.
  await Array.from({ length: SHAPE_TICKS }, (_, index) => index + 1).reduce(
    async (previous, tick) => {
      await previous;
      await page.getByRole("button", { exact: true, name: "Step" }).click();
      await expect(metrics).toContainText(`Tick ${String(tick)}`);
    },
    Promise.resolve(),
  );
  await expect(digest).toHaveText(cliDigest(model, values, SHAPE_TICKS));
  await expect(
    page.getByRole("alert").filter({ hasText: /The model (?:stopped|did not start)/u }),
  ).toHaveCount(0);
  await expect(page.getByRole("contentinfo", { name: "Status bar" })).not.toContainText(
    /Stopped by an error|Did not start/u,
  );
}

// Every registered model with a parameter that changes its space: the number of axes (a model's dimensions), the cells along them (a size, or a radius that bins a continuous space), or the cells of a space without axes (a planet's subdivisions, a network's nodes).
for (const { model, parameters, title } of shapeChanges()) {
  test(`${title} keeps running when a parameter changes its space, and when its defaults are restored`, async ({
    page,
  }) => {
    await page.goto(`./#/model/${model}`);
    await expect(page.locator('[data-world-ready="true"]')).toBeAttached({ timeout: OPEN_MS });
    // One parameter after another, as a person changes them: each change rebuilds the world the next starts from.
    await parameters.reduce(async (previous, { parameter, values }) => {
      await previous;
      // The lowest value first, then the highest: the space shrinks below the defaults' and grows past them, so a model's dimensions go from two to one, then from one to four.
      await values.reduce(async (earlier, value) => {
        await earlier;
        await enter(page, parameter, value);
        await expectRuns(page, model, { [parameter]: value });
      }, Promise.resolve());
      await page.getByRole("button", { exact: true, name: "Reset defaults" }).click();
      await expectRuns(page, model, {});
    }, Promise.resolve());
  });
}
