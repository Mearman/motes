import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import { showOnly, typeProblems, viewFrame } from "./support/views.ts";

/** The model whose printed TypeScript is checked against the whole TypeScript library and the model API. */
const MODEL_ROUTE = "#/model/flocking";
/** A line that reads as TypeScript but gives a value of the wrong type, which only the type check finds. */
const MISTYPED = '\nconst wrong: number = "text";\n';
/** A line that changes the program's text and nothing it means, so the program is checked again. */
const REMARK = "\n// Checked again.\n";
/** The request of one library declaration chunk, whatever hash the build gave it. */
const ONE_LIBRARY_CHUNK = "**/assets/lib.es5.d-*.js";
/** Loading the editor's chunks, the parser and drawing the blocks on a loaded machine. */
const EDITOR_OPEN_MS = 60_000;
/** The file names of the library declaration chunks the build writes, which only the palette's worker loads. */
const LIBRARY_CHUNK = /\/lib\.[\w.]+\.d-[\w-]+\.js$/u;

/** Run in the page before its own scripts. The default resource timing buffer holds 250 entries, which the application's own files and the library chunks overflow, dropping entries the check reads. It is page script, so it is written as text, outside this file's types. */
const ENLARGE_RESOURCE_BUFFER = "performance.setResourceTimingBufferSize(100000);";

/**
 * Time is no measure of whether the palette holds the page's thread (a loaded runner stretches every task), so this checks the structure that keeps it off: the page starts the palette worker, and the library declarations the language service reads, which are about a hundred chunks, are fetched by the worker and never by the page.
 */
test("the TypeScript view is type checked in a worker, which alone loads the library declarations, and marks the problems it finds", async ({
  page,
}) => {
  const workers: string[] = [];
  page.on("worker", (worker) => {
    workers.push(worker.url());
  });
  await page.addInitScript(ENLARGE_RESOURCE_BUFFER);
  await page.goto(`/${MODEL_ROUTE}`);
  await expect(page.getByRole("region", { name: "Model editor" })).toBeVisible({
    timeout: EDITOR_OPEN_MS,
  });
  await showOnly(page, "TypeScript");
  await expect
    .poll(() => workers.some((url) => url.includes("palette.worker")), {
      timeout: EDITOR_OPEN_MS,
    })
    .toBe(true);
  // The printed program imports the model API by its package path, which the check resolves, so it finds nothing.
  expect(await typeProblems(page)).toBe(0);

  // A script the page loads shows in its resource timing, a script a worker loads does not.
  const loadedByPage = await page.evaluate<string[]>(
    "performance.getEntriesByType('resource').map((entry) => entry.name)",
  );
  // The buffer holds the page's own files, so an empty one would make the next assertion pass for nothing.
  expect(loadedByPage.length).toBeGreaterThan(0);
  expect(loadedByPage.filter((url) => LIBRARY_CHUNK.test(new URL(url).pathname))).toEqual([]);

  const code = viewFrame(page, "TypeScript").getByRole("textbox", { name: "TypeScript" });
  await code.click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.insertText(MISTYPED);
  await expect
    .poll(
      async () =>
        Number(
          await viewFrame(page, "TypeScript")
            .locator("[data-type-problems]")
            .getAttribute("data-type-problems"),
        ),
      {
        timeout: EDITOR_OPEN_MS,
      },
    )
    .toBeGreaterThan(0);
});

test.describe("a library declaration whose request fails", () => {
  // The service worker answers the worker's requests out of the route's sight, so the page goes without one.
  test.use({ serviceWorkers: "block" });

  test("fails one type check, and the next edit's check loads it again", async ({ page }) => {
    let requests = 0;
    await page.route(ONE_LIBRARY_CHUNK, async (route) => {
      requests += 1;
      await (requests === 1 ? route.abort() : route.continue());
    });
    await page.goto(`/${MODEL_ROUTE}`);
    await expect(page.getByRole("region", { name: "Model editor" })).toBeVisible({
      timeout: EDITOR_OPEN_MS,
    });
    await showOnly(page, "TypeScript");
    // The failed check is reported as one problem.
    expect(await typeProblems(page)).toBe(1);

    await viewFrame(page, "TypeScript").getByRole("textbox", { name: "TypeScript" }).click();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.insertText(REMARK);
    await expect(viewFrame(page, "TypeScript").locator('[data-type-problems="0"]')).toBeVisible({
      timeout: EDITOR_OPEN_MS,
    });
  });
});
