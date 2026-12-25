import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";
import { ownExperimentLink } from "./support/code-links.ts";
import { pageReady } from "./support/page-ready.ts";
import { PYTHON_START_MS } from "./support/python-budget.ts";
import { ROUTE_PAGES } from "./support/route-pages.ts";
import { test } from "./support/stall-diagnostics.ts";

const DESKTOP = { height: 900, width: 1440 } as const;
/** Opening a page on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;
/** The heading an experiment on the Game of Life's code opens to. */
const OWN_HEADING = "Experiment: Game of Life";
/** The list the watch keeps, a property of the page's window. */
const FOUND = "motesUnheaded";

/**
 * Run in the page before the app: looks at the page after every change to it, and keeps what the main area says each time it does not hold exactly one level one heading, once per wording. A change is looked at before the next one is made, so a state the page passes through in a moment is seen as surely as one it stays in. Page script, as text: the checks are compiled without the DOM's types.
 */
const WATCH = `(() => {
  const found = (window.${FOUND} = []);
  const look = () => {
    const main = document.querySelector("main");
    if (main === null || main.childElementCount === 0) return;
    const headings = document.querySelectorAll("h1").length;
    const said = headings + " headings: " + main.textContent.trim().slice(0, 80);
    if (headings !== 1 && !found.includes(said)) found.push(said);
  };
  new MutationObserver(look).observe(document, { childList: true, subtree: true });
})()`;

/**
 * What the watch kept.
 * @param page - The page.
 * @returns One line for each state that did not hold exactly one level one heading.
 */
async function unheaded(page: Page): Promise<readonly string[]> {
  return page.evaluate<readonly string[]>(`window.${FOUND}`);
}

for (const route of Object.values(ROUTE_PAGES).flat()) {
  test(`the ${route.name} page has one level one heading from the first thing it draws until it is open`, async ({
    page,
  }) => {
    await page.addInitScript(WATCH);
    await page.setViewportSize(DESKTOP);
    await page.goto(`/${route.hash}`);
    await pageReady(page, route.heading, OPEN_MS);
    expect(await unheaded(page)).toEqual([]);
  });
}

for (const language of ["typescript", "python"] as const) {
  test(`an experiment on ${language} code has one level one heading while its code starts`, async ({
    page,
  }) => {
    test.setTimeout(OPEN_MS + PYTHON_START_MS);
    await page.addInitScript(WATCH);
    await page.setViewportSize(DESKTOP);
    await page.goto(`/${await ownExperimentLink(language)}`);
    await page.getByRole("button", { name: "Run the code" }).click({ timeout: OPEN_MS });
    await pageReady(page, OWN_HEADING, PYTHON_START_MS);
    expect(await unheaded(page)).toEqual([]);
  });
}
