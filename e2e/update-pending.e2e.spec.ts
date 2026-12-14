import { join } from "node:path";
import { expect, test } from "@playwright/test";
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
