import { join } from "node:path";
import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import { NEXT_BUILD, NEXT_BUILD_ID } from "./support/next-build.ts";
import { controlled, offlineReady, READY_MS, updateTaken, watchFaults } from "./support/offline.ts";
import { serveBuild } from "./support/static-server.ts";

/** The app's build, which the configuration's web server writes before any spec runs: the version deployed first. */
const DIST = join(import.meta.dirname, "..", "app", "dist");
/** Two loads of the whole app, the Python runtime included; this only guards against a hang. */
const TEST_MS = 600_000;
const VIEW_MS = 60_000;
/** A path under the Python runtime's, which the service worker answers from the network when the runtime's cache lacks it, so the response is the server's to end. */
const DOWNLOAD = "/pyodide/unfinished.bin";

/** A jump of the page's clock far beyond the wait the notice allows for the browser to activate the new version, so the check does not depend on the wait's value. */
const PAST_THE_WAIT_MS = 86_400_000;

test("taking an update while the running version is still answering a request says it is updating, and the update completes once the request ends", async ({
  context,
  page,
}) => {
  test.setTimeout(TEST_MS);
  const server = await serveBuild(DIST);
  try {
    const watch = await watchFaults(context, page, new URL(server.origin).origin);
    await page.goto(server.origin);
    await offlineReady(page, watch);
    await watch.leave();
    await page.goto(server.origin);
    expect(await controlled(page)).toBe(true);

    server.serve(NEXT_BUILD);
    const end = server.hold(DOWNLOAD);
    await page.evaluate(
      "navigator.serviceWorker.getRegistration().then((registration) => registration.update())",
    );
    const prompt = page.getByTestId("update-prompt");
    await expect(prompt).toHaveAttribute("data-update", "waiting", { timeout: READY_MS });
    // The running service worker has a request it has not finished answering: the browser keeps the new version waiting until it has.
    await page.evaluate(
      `fetch(${JSON.stringify(new URL(DOWNLOAD, server.origin).href)}).then((response) => { globalThis.unfinished = response.arrayBuffer(); })`,
    );
    await page.waitForFunction("globalThis.unfinished !== undefined");
    await prompt.getByRole("button", { name: "Reload" }).click();
    await expect(prompt).toHaveAttribute("data-update", "applying");
    await expect(prompt).toContainText("Updating.");
    await expect(page.getByTestId("offline-status")).not.toHaveAttribute(
      "data-build",
      NEXT_BUILD_ID,
    );

    end();
    await updateTaken(page, watch, NEXT_BUILD_ID, VIEW_MS);
  } finally {
    await server.close();
  }
});

test("an update the browser does not activate offers a plain reload and keeps Dismiss, and the reloaded page offers the update again", async ({
  context,
  page,
}) => {
  test.setTimeout(TEST_MS);
  const server = await serveBuild(DIST);
  try {
    const watch = await watchFaults(context, page, new URL(server.origin).origin);
    await page.goto(server.origin);
    await offlineReady(page, watch);
    await watch.leave();
    await page.goto(server.origin);
    expect(await controlled(page)).toBe(true);

    server.serve(NEXT_BUILD);
    const end = server.hold(DOWNLOAD);
    await page.evaluate(
      "navigator.serviceWorker.getRegistration().then((registration) => registration.update())",
    );
    const prompt = page.getByTestId("update-prompt");
    await expect(prompt).toHaveAttribute("data-update", "waiting", { timeout: READY_MS });
    await page.evaluate(
      `fetch(${JSON.stringify(new URL(DOWNLOAD, server.origin).href)}).then((response) => { globalThis.unfinished = response.arrayBuffer(); })`,
    );
    await page.waitForFunction("globalThis.unfinished !== undefined");
    // The page's clock is the test's, so the wait for the browser passes by jumping the clock and not by waiting for it.
    await page.clock.install();
    await prompt.getByRole("button", { name: "Reload" }).click();
    await expect(prompt).toHaveAttribute("data-update", "applying");
    await page.clock.fastForward(PAST_THE_WAIT_MS);
    await expect(prompt).toHaveAttribute("data-update", "stalled");
    // The faked clock holds the page's animation frames still, which the clicks' checks wait for.
    await page.clock.resume();
    await expect(prompt.getByRole("button", { name: "Dismiss" })).toBeEnabled();
    const reload = prompt.getByRole("button", { name: "Reload" });
    await expect(reload).toBeEnabled();

    // The click starts a navigation that detaches the button, which a pressed click would retry on the new page.
    await Promise.all([page.waitForEvent("load"), reload.dispatchEvent("click")]);
    await page.clock.resume();
    // The browser still holds the new version back, so the reloaded page offers it again, and the update completes by itself once the request has ended.
    await expect(prompt).toHaveAttribute("data-update", "waiting", { timeout: READY_MS });
    end();
    await updateTaken(page, watch, NEXT_BUILD_ID, VIEW_MS);
  } finally {
    await server.close();
  }
});
