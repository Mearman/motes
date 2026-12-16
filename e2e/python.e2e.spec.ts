import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import type { Page } from "@playwright/test";
import { createModelWorld } from "@mearman/motes-wasm";
import { fnv1a64 } from "../src/web/index.ts";
import { showOnly, viewFrame } from "./support/views.ts";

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
 * Shows a model's Python in the editor and checks that showing the blocks and the Python again changes nothing.
 * @param page - The model's page.
 */
async function openPython(page: Page): Promise<void> {
  await showOnly(page, "Python");
  const code = viewFrame(page, "Python").getByRole("textbox", { name: "Python" });
  const printed = await code.textContent();
  // The views are switched one after another, each checked before the next.
  await (["Blocks", "Python", "Blocks", "Python"] as const).reduce(async (previous, view) => {
    await previous;
    await showOnly(page, view);
  }, Promise.resolve());
  expect(await code.textContent()).toBe(printed);
  await expect(viewFrame(page, "Python").locator(".cm-lintRange-error")).toHaveCount(0);
}

/**
 * Runs the Python model shown in Pyodide and checks it reaches the registered model's world.
 * @param page - The model's page, with its Python source shown.
 * @param id - The model.
 */
async function runPython(page: Page, id: string): Promise<void> {
  const run = viewFrame(page, "Python").getByRole("form", { name: "Run in Python" });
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

for (const id of ["life", "forest-fire", "flocking"]) {
  test(`opens the ${id} model's Python, switches it with the blocks without a change, and runs it in Pyodide to the registered model's world`, async ({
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
