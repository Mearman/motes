import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { createModelWorld } from "@mearman/motes-wasm";
import { fnv1a64 } from "../src/web/index.ts";

const SEED = 7;
const TICKS = 25;
/** Starting Pyodide and installing the engine in a fresh browser downloads and compiles about fourteen megabytes. */
const PYTHON_START_MS = 180_000;

/**
 * The digest of the registered model's snapshot after a run, which the Python source must reproduce on the Python package.
 * @param id - The model.
 * @returns The digest.
 */
function registeredDigest(id: string): string {
  using world = createModelWorld(id, {}, SEED);
  world.run(TICKS);

  return fnv1a64(world.serialise());
}

/**
 * Shows a model's Python source in the editor and checks that switching between blocks and code changes nothing.
 * @param page - The model's page.
 */
async function openPython(page: Page): Promise<void> {
  const source = page.getByRole("region", { name: "Model source" });
  await source
    .getByRole("radiogroup", { name: "Source language" })
    .getByText("Python", { exact: true })
    .click();
  const editor = source.getByRole("region", { name: "Model editor" });
  await expect(editor).toHaveAttribute("data-language", "py");
  await expect(editor.getByTestId("editor-status")).toHaveText("No syntax errors");
  await expect(page.locator(".blocklyDraggable").first()).toBeVisible();
  // The views are switched one after another, each switch checked before the next.
  await ["Code", "Split", "Blocks", "Code", "Blocks"].reduce(async (previous, view) => {
    await previous;
    await editor.getByRole("radiogroup", { name: "View" }).getByText(view, { exact: true }).click();
    await expect(editor.getByRole("radio", { name: view })).toBeChecked();
  }, Promise.resolve());
  await expect(source.getByRole("button", { name: "Restore the shipped source" })).toHaveCount(0);
}

/**
 * Runs the Python model shown in Pyodide and checks it reaches the registered model's world.
 * @param page - The model's page, with its Python source shown.
 * @param id - The model.
 */
async function runPython(page: Page, id: string): Promise<void> {
  const run = page
    .getByRole("region", { name: "Model source" })
    .getByRole("form", { name: "Run in Python" });
  await run.getByLabel("Seed").fill(String(SEED));
  await run.getByLabel("Ticks").fill(String(TICKS));
  await run.getByRole("button", { name: "Run in Python" }).click();
  await expect(run.getByRole("status")).toHaveText(
    `Tick ${String(TICKS)}, snapshot digest ${registeredDigest(id)}`,
    { timeout: PYTHON_START_MS },
  );
}

/**
 * Waits for the app to say it works offline: the service worker has cached the shell, taken control and cached the Python runtime.
 * @param page - The page.
 */
async function offlineReady(page: Page): Promise<void> {
  await expect(page.getByTestId("offline-status")).toHaveAttribute("data-offline", "ready", {
    timeout: PYTHON_START_MS,
  });
}

for (const id of ["life", "forest-fire"]) {
  test(`opens the ${id} model's block form and runs its printed Python in Pyodide to the registered model's world`, async ({
    page,
  }) => {
    test.setTimeout(PYTHON_START_MS);
    const errors: string[] = [];
    page.on("pageerror", (error) => {
      errors.push(error.message);
    });
    await page.goto(`./#/model/${id}`);
    await expect(page.getByRole("region", { name: "Model editor" })).toBeVisible();
    await runPython(page, id);
    expect(errors).toEqual([]);
  });
}

for (const id of ["flocking"]) {
  test(`opens the Python ${id} model, switches blocks and code without a change, and runs it in Pyodide to the registered model's world`, async ({
    page,
  }) => {
    test.setTimeout(PYTHON_START_MS);
    const errors: string[] = [];
    page.on("pageerror", (error) => {
      errors.push(error.message);
    });
    await page.goto(`./#/model/${id}`);
    await openPython(page);
    await runPython(page, id);
    expect(errors).toEqual([]);
  });
}

test("runs a Python model offline once Pyodide and the engine have been fetched", async ({
  context,
  page,
}) => {
  test.setTimeout(PYTHON_START_MS);
  await page.goto("./#/model/flocking");
  await offlineReady(page);
  await page.reload();
  await openPython(page);
  await runPython(page, "flocking");

  await context.setOffline(true);
  await page.reload();
  await openPython(page);
  await runPython(page, "flocking");
  await context.setOffline(false);
});
