import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { instantiate, modelById } from "../src/models/index.ts";
import { fnv1a64 } from "../src/web/index.ts";

const SEED = 7;
const TICKS = 25;
/** Starting Pyodide and installing the engine in a fresh browser downloads and compiles about fourteen megabytes. */
const PYTHON_START_MS = 180_000;

/**
 * The digest of the TypeScript model's snapshot after a run, which the Python model must reproduce on the Rust engine.
 * @param id - The model.
 * @returns The digest.
 */
function typescriptDigest(id: string): string {
  const instance = instantiate(modelById(id), {}, SEED);
  instance.world.run(TICKS);

  return fnv1a64(instance.world.serialise());
}

/**
 * Shows a model's Python source in the editor and checks that switching between blocks and code changes nothing.
 * @param page - The model's page.
 */
async function openPython(page: Page): Promise<void> {
  const source = page.getByRole("region", { name: "Model source" });
  await source
    .getByRole("tablist", { name: "Source language" })
    .getByRole("tab", { name: "Python" })
    .click();
  const editor = source.getByRole("region", { name: "Model editor" });
  await expect(editor.getByRole("combobox")).toHaveValue("py");
  await expect(editor.locator(".motes-editor-status")).toHaveText("No syntax errors");
  await expect(page.locator(".blocklyDraggable").first()).toBeVisible();
  // The views are switched one after another, each switch checked before the next.
  await ["Code", "Split", "Blocks", "Code", "Blocks"].reduce(async (previous, view) => {
    await previous;
    await editor.getByRole("tab", { name: view }).click();
    await expect(editor.getByRole("tab", { name: view })).toHaveAttribute("aria-selected", "true");
  }, Promise.resolve());
  await expect(source.getByRole("button", { name: "Restore the shipped source" })).toHaveCount(0);
}

/**
 * Runs the Python model shown in Pyodide and checks it reaches the TypeScript model's world.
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
    `Tick ${String(TICKS)}, snapshot digest ${typescriptDigest(id)}`,
    { timeout: PYTHON_START_MS },
  );
}

/**
 * Dismisses the service worker's notice that the app works offline, which sits over the foot of the page, where the run form is.
 * @param page - The page.
 */
async function dismissNotice(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Dismiss" }).click({ timeout: PYTHON_START_MS });
}

for (const id of ["life", "forest-fire", "flocking"]) {
  test(`opens the Python ${id} model, switches blocks and code without a change, and runs it in Pyodide to the TypeScript model's world`, async ({
    page,
  }) => {
    test.setTimeout(PYTHON_START_MS);
    const errors: string[] = [];
    page.on("pageerror", (error) => {
      errors.push(error.message);
    });
    await page.goto(`./#/model/${id}`);
    await openPython(page);
    await dismissNotice(page);
    await runPython(page, id);
    expect(errors).toEqual([]);
  });
}

test("runs a Python model offline once Pyodide and the engine have been fetched", async ({
  context,
  page,
}) => {
  test.setTimeout(PYTHON_START_MS);
  await page.goto("./#/model/life");
  await dismissNotice(page);
  // The service worker takes control on the load after it installs, and only then caches what the Python worker fetches.
  await page.evaluate("navigator.serviceWorker.ready.then(() => true)");
  await page.reload();
  await expect
    .poll(async () => page.evaluate("navigator.serviceWorker.controller !== null"))
    .toBe(true);
  await openPython(page);
  await runPython(page, "life");

  await context.setOffline(true);
  await page.reload();
  await openPython(page);
  await runPython(page, "life");
  await context.setOffline(false);
});
