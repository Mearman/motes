import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import type { Page } from "@playwright/test";
import { VERSION_FILE } from "../app/src/offline/paths.ts";
import {
  controlled,
  cutNetwork,
  offlineReady,
  READY_MS,
  updateTaken,
  watchFaults,
} from "./support/offline.ts";
import { NEXT_BUILD, NEXT_BUILD_ID } from "./support/next-build.ts";
import { serveBuild } from "./support/static-server.ts";
import { showView, typeProblems } from "./support/views.ts";

/** The app's build, which the configuration's web server writes before any spec runs: the version deployed first. */
const DIST = join(import.meta.dirname, "..", "app", "dist");
/** Two loads of the whole app, the Python runtime included; this only guards against a hang. */
const TEST_MS = 600_000;
const VIEW_MS = 60_000;
const TICK_PATTERN = /Tick (?<tick>\d+)/u;

/**
 * The build id a build's `version.json` names.
 * @param directory - The build.
 * @returns The id.
 */
function buildOf(directory: string): string {
  const version: unknown = JSON.parse(readFileSync(join(directory, VERSION_FILE), "utf8"));
  if (
    typeof version !== "object" ||
    version === null ||
    !("build" in version) ||
    typeof version.build !== "string"
  ) {
    throw new Error(`${directory} names no build`);
  }

  return version.build;
}

/**
 * The tick the viewer shows.
 * @param page - The model's page.
 * @returns The tick.
 */
async function tickOf(page: Page): Promise<number> {
  return Number(
    TICK_PATTERN.exec((await page.getByTestId("metrics").textContent()) ?? "")?.groups?.tick,
  );
}

test("a redeployment is offered without interrupting a running simulation, and once taken the new version works offline", async ({
  browserName,
  context,
  page,
}) => {
  test.setTimeout(TEST_MS);
  const first = buildOf(DIST);
  const second = buildOf(NEXT_BUILD);
  expect(second).toBe(NEXT_BUILD_ID);
  expect(first).not.toBe(second);
  const server = await serveBuild(DIST);
  try {
    const watch = await watchFaults(context, page, new URL(server.origin).origin);
    const status = page.getByTestId("offline-status");
    await page.goto(server.origin);
    await offlineReady(page, watch);
    await expect(status).toHaveAttribute("data-build", first);

    await watch.leave();
    await page.goto(`${server.origin}#/model/life`);
    expect(await controlled(page)).toBe(true);
    await expect(page.getByRole("img", { name: / at tick \d+$/u })).toBeVisible({
      timeout: VIEW_MS,
    });
    await page
      .getByRole("toolbar", { name: "Run controls" })
      .getByRole("button", { name: "Play" })
      .click();
    await expect.poll(async () => tickOf(page)).toBeGreaterThan(0);
    // A mark on this document: a reload, which would end the run, would lose it.
    await page.evaluate("globalThis.motesUpdateMark = true");
    // The editor's palette worker is still loading its modules through the running service worker, which the browser must finish answering before it activates a new version; its type check ending says it has.
    await showView(page, "TypeScript");
    await typeProblems(page);

    server.serve(NEXT_BUILD);
    await page.evaluate(
      "navigator.serviceWorker.getRegistration().then((registration) => registration.update())",
    );
    const prompt = page.getByTestId("update-prompt");
    await expect(prompt).toContainText("A new version is available.", { timeout: READY_MS });
    // The run goes on under the notice: the page is the same document and the ticks still advance.
    const offered = await tickOf(page);
    await expect.poll(async () => tickOf(page), { timeout: VIEW_MS }).toBeGreaterThan(offered);
    expect(await page.evaluate("globalThis.motesUpdateMark === true")).toBe(true);
    await expect(status).toHaveAttribute("data-build", first);

    await page
      .getByRole("toolbar", { name: "Run controls" })
      .getByRole("button", { name: "Pause" })
      .click();
    await prompt.getByRole("button", { name: "Reload" }).click();
    await updateTaken(page, watch, second, VIEW_MS);
    await expect(page.locator('meta[name="motes-build"]')).toHaveAttribute("content", second);
    await offlineReady(page, watch);

    server.cut();
    await cutNetwork(context, browserName);
    await watch.leave();
    await page.goto(`${server.origin}#/model/life`);
    expect(await controlled(page)).toBe(true);
    await expect(status).toHaveAttribute("data-build", second);
    await expect(page.getByRole("img", { name: / at tick \d+$/u })).toBeVisible({
      timeout: VIEW_MS,
    });
    await page
      .getByRole("toolbar", { name: "Run controls" })
      .getByRole("button", { name: "Step" })
      .click();
    await expect(page.getByTestId("metrics")).toContainText("Tick 1");
    expect(watch.faults).toEqual({ errors: [], failed: [], foreign: [] });
  } finally {
    await server.close();
  }
});
