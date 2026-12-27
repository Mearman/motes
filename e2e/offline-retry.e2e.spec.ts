import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect } from "@playwright/test";
import { PYODIDE_DIRECTORY } from "../app/src/offline/paths.ts";
import { test } from "./support/stall-diagnostics.ts";
import { controlled, offlineReady, READY_MS, watchFaults } from "./support/offline.ts";
import { serveBuild } from "./support/static-server.ts";

/** The app's build, which the configuration's web server writes before any spec runs. */
const DIST = join(import.meta.dirname, "..", "app", "dist");

/**
 * A file the service worker precaches that the first page does not need to run: the last icon of the web app manifest, which only an installed app displays.
 * @returns Its path on the server, from the root.
 */
function precachedIcon(): string {
  const manifest: unknown = JSON.parse(readFileSync(join(DIST, "manifest.webmanifest"), "utf8"));
  if (
    typeof manifest !== "object" ||
    manifest === null ||
    !("icons" in manifest) ||
    !Array.isArray(manifest.icons)
  ) {
    throw new Error("the manifest lists no icons");
  }
  const icon: unknown = manifest.icons.at(-1);
  if (
    typeof icon !== "object" ||
    icon === null ||
    !("src" in icon) ||
    typeof icon.src !== "string"
  ) {
    throw new Error("the manifest's last icon has no source");
  }

  return `/${icon.src.replace(/^\//u, "")}`;
}

/**
 * The motes wheel the build serves for Pyodide, which the page fetches last of the Python runtime's files.
 * @returns Its path on the server, from the root.
 */
function servedWheel(): string {
  const wheels = readdirSync(join(DIST, PYODIDE_DIRECTORY)).filter((name) => name.endsWith(".whl"));
  const [wheel] = wheels;
  if (wheel === undefined || wheels.length > 1) {
    throw new Error(`expected one wheel in the build, found ${JSON.stringify(wheels)}`);
  }

  return `/${PYODIDE_DIRECTORY}${wheel}`;
}

test("a file the server refuses is named in the faults, which its message on the console leaves out", async ({
  browserName,
  context,
  page,
}) => {
  const server = await serveBuild(DIST);
  try {
    const address = new URL("version.json", server.origin).href;
    const watch = await watchFaults(context, page, new URL(server.origin).origin);
    // An image rather than the app, whose own requests would be among the answers.
    await page.goto(new URL(precachedIcon(), server.origin).href);
    server.failOnce("/version.json");
    await page.evaluate("fetch('/version.json').then((response) => response.status)");

    await expect.poll(() => watch.refused()).toEqual([`503 ${address}`]);
    // Firefox writes nothing on the console for a request the page made itself.
    if (browserName === "firefox") {
      expect(watch.faults.errors).toEqual([]);
    } else {
      await expect.poll(() => watch.faults.errors).toEqual([expect.stringContaining(address)]);
    }
  } finally {
    await server.close();
  }
});

test("a service worker that fails to install once is registered again and the app still becomes ready for offline use", async ({
  context,
  page,
}) => {
  const server = await serveBuild(DIST);
  try {
    // The server refuses the icon once, as a deployment still settling can, which fails the first install.
    server.failOnce(precachedIcon());
    const watch = await watchFaults(context, page, new URL(server.origin).origin);
    await page.goto(server.origin);
    const status = page.getByTestId("offline-status");
    await expect(status).toHaveAttribute("data-offline", "retrying", { timeout: READY_MS });
    await expect(status).toContainText("Not ready to work offline");
    await expect(status).toContainText("Trying again (attempt 2 of");
    await offlineReady(page, watch);
    await watch.leave();
    await page.goto(server.origin);
    expect(await controlled(page)).toBe(true);
  } finally {
    await server.close();
  }
});

test("a Python runtime file the server refuses once is fetched again and the app still becomes ready for offline use", async ({
  context,
  page,
}) => {
  const server = await serveBuild(DIST);
  try {
    // The server refuses the wheel once, as a deployment still settling can, after the service worker has installed and the rest of the runtime is cached.
    const wheel = servedWheel();
    server.failOnce(wheel);
    const watch = await watchFaults(context, page, new URL(server.origin).origin);
    await page.goto(server.origin);
    const status = page.getByTestId("offline-status");
    await expect(status).toHaveAttribute("data-offline", "retrying", { timeout: READY_MS });
    await expect(status).toContainText(`${wheel} answered`);
    await expect(status).toContainText("Trying again (attempt 2 of");
    await offlineReady(page, watch);
  } finally {
    await server.close();
  }
});
