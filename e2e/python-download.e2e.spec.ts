import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";
import { codeLink, ownExperimentLink } from "./support/code-links.ts";
import { pageReady } from "./support/page-ready.ts";
import { PYTHON_START_MS } from "./support/python-budget.ts";
import { test } from "./support/stall-diagnostics.ts";

/** Opening a page on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;
/** The files Python is made of, which the site serves in a folder of their own. */
const PYTHON_FILES = "**/pyodide/**";

// A service worker answers from its cache, out of reach of the page's routes.
test.use({ serviceWorkers: "block" });

/**
 * Fails every download of Python and collects what the page leaves uncaught.
 * @param page - The page, before it opens.
 * @returns The messages, filled in as they come.
 */
async function withoutPython(page: Page): Promise<readonly string[]> {
  const uncaught: string[] = [];
  page.on("pageerror", (error) => {
    uncaught.push(error.message);
  });
  await page.route(PYTHON_FILES, async (route) => route.abort("connectionfailed"));

  return uncaught;
}

test("an experiment whose Python cannot be downloaded says so, leaves no error uncaught, and opens at another try once it can", async ({
  page,
}) => {
  test.setTimeout(PYTHON_START_MS + OPEN_MS);
  const uncaught = await withoutPython(page);
  await page.goto(`/${await ownExperimentLink("python")}`);
  await page.getByRole("button", { name: "Run the code" }).click({ timeout: OPEN_MS });
  await expect(page.getByRole("alert")).toContainText("Python could not be downloaded", {
    timeout: OPEN_MS,
  });

  await page.unroute(PYTHON_FILES);
  await page.getByRole("button", { name: "Try again" }).click();
  await pageReady(page, "Experiment: Game of Life", PYTHON_START_MS);
  // Read last: a rejection nobody handles is reported after the page has said what went wrong.
  expect(uncaught).toEqual([]);
});

test("a model whose Python cannot be downloaded says so and leaves no error uncaught", async ({
  page,
}) => {
  const uncaught = await withoutPython(page);
  await page.goto(`/${await codeLink("python")}`);
  await page
    .getByRole("region", { name: "Model pane" })
    .getByRole("button", { name: "Run the code" })
    .click({ timeout: OPEN_MS });
  await expect(page.getByText("Python could not be downloaded").first()).toBeVisible({
    timeout: OPEN_MS,
  });
  await page.goto("/#/");
  await pageReady(page, "Models", OPEN_MS);
  expect(uncaught).toEqual([]);
});
