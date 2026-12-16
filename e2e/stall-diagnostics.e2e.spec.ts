import type { Attaching, Diagnostics, PageReport } from "./support/stall-diagnostics.ts";
import { expect } from "@playwright/test";
import { DIAGNOSTICS_ATTACHMENT, attachIfFailed, test } from "./support/stall-diagnostics.ts";

const ORIGIN = "http://stall.test";
/** How long the page's main thread is held in the test, in milliseconds: well past the stall threshold in every engine. */
const BUSY_MS = 300;
const STALL_FLOOR_MS = 100;

/**
 * The stall record of a page that answered.
 * @param diagnostics - What was collected.
 * @returns The record.
 */
function stallsOf(diagnostics: Readonly<Diagnostics>): NonNullable<PageReport["stalls"]> {
  const { page } = diagnostics;
  if ("unreadable" in page || page.stalls === null) {
    throw new Error(`the page gave no stall record: ${JSON.stringify(page)}`);
  }

  return page.stalls;
}

test("a page's diagnostics name a stalled main thread, a request that never answered and the service worker", async ({
  diagnostics,
  page,
}) => {
  await page.route(`${ORIGIN}/**`, async (route) => {
    if (new URL(route.request().url()).pathname === "/hang") {
      // Never answered: the request stays in flight.
      return;
    }
    await route.fulfill({ body: "<!doctype html><title>stall</title>", contentType: "text/html" });
  });
  await page.goto(`${ORIGIN}/`);
  await page.evaluate("void fetch('/hang')");
  // A task of the page's own, as the app's work is: a script the harness evaluates is not counted as a long task.
  await page.evaluate(
    `setTimeout(() => { const end = performance.now() + ${String(BUSY_MS)}; while (performance.now() < end); }, 0)`,
  );
  // Waits in the page, whose timers and observer report only once the stalled task has ended.
  await page.evaluate(`new Promise((resolve) => setTimeout(resolve, ${String(BUSY_MS * 2)}))`);

  const collected = await diagnostics.collect();

  expect(collected.pendingRequests.map((request) => request.url)).toEqual([`${ORIGIN}/hang`]);
  const stalls = stallsOf(collected);
  // Late ticks are kept in every engine, long tasks only where the engine has them.
  const seen = stalls.longTaskApi ? [...stalls.longTasks, ...stalls.lateTicks] : stalls.lateTicks;
  expect(Math.max(0, ...seen.map((entry) => entry.durationMs))).toBeGreaterThan(STALL_FLOOR_MS);
  expect(collected.page).toMatchObject({ serviceWorker: { supported: expect.any(Boolean) } });
});

test("a test that failed carries the diagnostics as an attachment, and one that passed carries none", async ({
  diagnostics,
}) => {
  const attached: { name: string; body: string }[] = [];
  const attach: Attaching["attach"] = async (name, options) => {
    attached.push({ body: String(options?.body), name });
    await Promise.resolve();
  };

  expect(
    await attachIfFailed({ attach, expectedStatus: "passed", status: "passed" }, diagnostics),
  ).toBe(false);
  expect(attached).toEqual([]);
  expect(
    await attachIfFailed({ attach, expectedStatus: "passed", status: "timedOut" }, diagnostics),
  ).toBe(true);
  expect(attached.map((attachment) => attachment.name)).toEqual([DIAGNOSTICS_ATTACHMENT]);
  expect(JSON.parse(attached[0]?.body ?? "")).toHaveProperty("pendingRequests");
  expect(JSON.parse(attached[0]?.body ?? "")).toHaveProperty("page");
});
