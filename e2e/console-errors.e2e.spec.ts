import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import { finishExperiment } from "./support/experiment-search.ts";
import { pageReady } from "./support/page-ready.ts";
import { LINKED_HEADING, ROUTE_PAGES } from "./support/route-pages.ts";

const DESKTOP = { height: 900, width: 1440 } as const;
/** The windows a desktop's page is narrowed to and widened from: a tablet, a phone and the reflow width. */
const NARROWED = [
  { height: 1024, width: 768 },
  { height: 667, width: 375 },
  { height: 568, width: 320 },
] as const;
/** Opening a page on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;

/** The message a browser reports when a resize observer's callback changes what it observes: the specification names it a loop completed with notifications left for the next frame, not a fault, and WebKit alone writes it to the console as an error. */
const OBSERVER_LOOP = /^ResizeObserver loop completed with undelivered notifications\.?$/u;

/**
 * Collects the errors the page reports.
 * @param page - The page, before it navigates.
 * @returns The errors, filled as they come.
 */
function errorsOf(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (error) => {
    if (!OBSERVER_LOOP.test(error.message)) {
      errors.push(error.message);
    }
  });
  page.on("console", (message) => {
    if (message.type() === "error" && !OBSERVER_LOOP.test(message.text())) {
      errors.push(message.text());
    }
  });

  return errors;
}

/**
 * Narrows the window through each size and widens it again, waiting after each for the page to have drawn at it.
 * @param page - The page.
 */
async function resizeThrough(page: Page): Promise<void> {
  await [...NARROWED, DESKTOP].reduce(async (previous, size) => {
    await previous;
    await page.setViewportSize(size);
    // Two frames: one for the sizes observed to be reported, one for what they redraw.
    await page.evaluate(
      "new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))",
    );
  }, Promise.resolve());
}

for (const route of Object.values(ROUTE_PAGES).flat()) {
  test(`the ${route.name} page reports no error as its window is narrowed and widened`, async ({
    page,
  }) => {
    const errors = errorsOf(page);
    await page.setViewportSize(DESKTOP);
    await page.goto(`/${route.hash}`);
    await pageReady(page, route.heading, OPEN_MS);
    await resizeThrough(page);
    expect(errors).toEqual([]);
  });
}

test("a finished search and analysis report no error as their window is narrowed and widened", async ({
  page,
}) => {
  const errors = errorsOf(page);
  await page.setViewportSize(DESKTOP);
  await page.goto("/#/experiments/example/predator-prey-coexistence");
  await pageReady(page, LINKED_HEADING, OPEN_MS);
  await finishExperiment(page);
  await resizeThrough(page);
  expect(errors).toEqual([]);
});
