import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import { watchWorkers } from "./support/worker-failures.ts";
import type { Tripwire } from "./support/worker-failures.ts";

const ORIGIN = "http://worker-failures.test";
const NOT_FOUND = 404;
/** Longer than any failure here takes to be reported, so a wait that ends does so because the wire tripped, not because the poll ran out; the test's own limit is what fails a wire that never trips. */
const POLL_MS = 600_000;

/**
 * Opens an empty page of the check's own origin with its workers watched.
 * @param page - The page.
 * @returns The page's wire.
 */
async function watchedPage(page: Page): Promise<Tripwire> {
  await page.route(`${ORIGIN}/**`, async (route) => {
    if (new URL(route.request().url()).pathname === "/") {
      await route.fulfill({
        body: "<!doctype html><title>workers</title>",
        contentType: "text/html",
      });
    } else {
      await route.fulfill({ status: NOT_FOUND });
    }
  });
  const wire = await watchWorkers(page);
  await page.goto(`${ORIGIN}/`);

  return wire;
}

/**
 * Starts a worker from a script, as a check starts the entry it waits on, and waits for it to publish a flag it never publishes.
 * @param page - The page.
 * @param wire - The page's wire.
 * @param body - The worker's script.
 * @param type - Whether it is a classic or a module worker.
 * @returns The wait, which only the wire can end.
 */
async function waitOnWorker(
  page: Page,
  wire: Tripwire,
  body: string,
  type: "classic" | "module",
): Promise<void> {
  await page.evaluate(
    `globalThis.started = new Worker(URL.createObjectURL(new Blob([${JSON.stringify(body)}], { type: "text/javascript" })), { type: ${JSON.stringify(type)} })`,
  );
  await wire.during(
    expect
      .poll(async () => page.evaluate("globalThis.published === true"), { timeout: POLL_MS })
      .toBe(true),
  );
}

test("a worker that throws as it starts ends the wait for it at once with its own error", async ({
  page,
}) => {
  const wire = await watchedPage(page);
  await expect(
    waitOnWorker(page, wire, 'throw new Error("the worker\'s own error");', "classic"),
  ).rejects.toThrow(/^the worker blob:.* failed: .*the worker's own error/u);
});

test("a module worker whose import cannot load ends the wait for it at once with its error event", async ({
  page,
}) => {
  const wire = await watchedPage(page);
  // The page's origin answers every path but its own with 404, so the import is refused at once.
  await expect(
    waitOnWorker(page, wire, `import "${ORIGIN}/missing.js";`, "module"),
  ).rejects.toThrow(/^the worker blob:/u);
});

test("an uncaught error in the page ends a wait at once, quoting the page's last console lines", async ({
  page,
}) => {
  const wire = await watchedPage(page);
  // Its rejection is expected before the page is made to throw, so it is never a rejection nothing handles.
  const failed = expect(
    wire.during(
      expect
        .poll(async () => page.evaluate("globalThis.published === true"), { timeout: POLL_MS })
        .toBe(true),
    ),
  ).rejects.toThrow(
    /^the page threw: the page's own error\nlast console lines:\n\[page log\] the page's own line$/u,
  );
  await page.evaluate(`(() => {
    console.log("the page's own line");
    setTimeout(() => { throw new Error("the page's own error"); }, 0);
  })()`);
  await failed;
});
