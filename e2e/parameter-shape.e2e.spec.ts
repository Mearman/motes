import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";
import { createModelWorld } from "@mearman/motes-wasm";
import type { ParameterValue, Values } from "@mearman/motes-wasm";
import { fnv1a64 } from "../src/web/index.ts";
import { shapeChanges } from "../test/support/shape-changes.ts";
import { test } from "./support/stall-diagnostics.ts";

/** Opening a model page on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;
/** The ticks stepped after each rebuild: enough that the rebuilt world has run, few enough that the largest lattice a parameter allows steps quickly. */
const TICKS = 2;

/**
 * The digest of a registered model's snapshot after it has been built and stepped one tick at a time, its metrics read after the build and after each tick, as the viewer's run reads them for its plot. The engine here is the WebAssembly build of the Rust engine the command line runs, which the every-model check holds to the committed Rust baselines.
 * @param model - The model's id.
 * @param values - Values over its defaults.
 * @param seed - The seed.
 * @param ticks - The ticks stepped.
 * @returns The digest.
 */
function digestAt(model: string, values: Values, seed: number, ticks: number): string {
  using world = createModelWorld(model, values, seed);
  world.metrics();
  for (let tick = 0; tick < ticks; tick++) {
    world.step();
    world.metrics();
  }

  return fnv1a64(world.serialise());
}

/**
 * Enters a value in a parameter's field of the parameters panel.
 * @param page - The model's page.
 * @param parameter - The parameter's name.
 * @param value - The value.
 * @throws TypeError for a choice, whose control this check does not drive yet: a choice that changes the lattice must be given one here rather than pass unchecked.
 */
async function enter(page: Page, parameter: string, value: ParameterValue): Promise<void> {
  if (typeof value !== "number") {
    throw new TypeError(
      `${parameter} changes the lattice at the choice ${value}, which this check cannot choose yet`,
    );
  }
  const field = page.getByRole("textbox", { exact: true, name: parameter });
  await field.fill(String(value));
  await field.press("Enter");
  await expect(field).not.toHaveAttribute("aria-invalid", "true");
}

/**
 * Checks that the world the viewer rebuilt runs: it shows the engine's digest of the new world at tick 0, steps to {@link TICKS} with the engine's digest there, and says nothing stopped it.
 * @param page - The model's page.
 * @param model - The model's id.
 * @param values - The values the panel now holds, over the defaults.
 */
async function expectRuns(page: Page, model: string, values: Values): Promise<void> {
  const seed = Number(await page.getByRole("textbox", { exact: true, name: "Seed" }).inputValue());
  const digest = page.getByRole("status", { name: "Snapshot digest" });
  const metrics = page.getByTestId("metrics");
  // The rebuild waits for the panel's changes to settle, so the steps are taken once the new world is shown.
  await expect(digest).toHaveText(digestAt(model, values, seed, 0));
  // One step after another, each shown before the next is taken.
  await Array.from({ length: TICKS }, (_, index) => index + 1).reduce(async (previous, tick) => {
    await previous;
    await page.getByRole("button", { exact: true, name: "Step" }).click();
    await expect(metrics).toContainText(`Tick ${String(tick)}`);
  }, Promise.resolve());
  await expect(digest).toHaveText(digestAt(model, values, seed, TICKS));
  await expect(page.getByRole("alert").filter({ hasText: "The model stopped" })).toHaveCount(0);
  await expect(page.getByRole("contentinfo", { name: "Status bar" })).not.toContainText(
    "Stopped by an error",
  );
}

// Every registered model with a parameter that changes its lattice: the number of axes (a model's dimensions) or the cells along them (a size, or a radius that bins a continuous space).
for (const { model, parameters, title } of shapeChanges()) {
  test(`${title} keeps running when a parameter changes its lattice, and when its defaults are restored`, async ({
    page,
  }) => {
    await page.goto(`./#/model/${model}`);
    await expect(page.locator('[data-world-ready="true"]')).toBeAttached({ timeout: OPEN_MS });
    // One parameter after another, as a person changes them: each change rebuilds the world the next starts from.
    await parameters.reduce(async (previous, { parameter, values }) => {
      await previous;
      // The lowest value first, then the highest: the lattice shrinks below the defaults' and grows past them, so a model's dimensions go from two to one, then from one to four.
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
