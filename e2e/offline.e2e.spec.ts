import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { createModelWorld, createSearch, listModels } from "@mearman/motes-wasm";
import type { EvaluationRecord } from "@mearman/motes-wasm";
import { NEVER_CACHED } from "../app/offline-assets.ts";
import { fnv1a64 } from "../src/web/index.ts";
import { controlled, cutNetwork, offlineReady, READY_MS, watchFaults } from "./support/offline.ts";
import { expectPaletteName } from "./support/palette.ts";
import type { FaultWatch } from "./support/offline.ts";
import { serveBuild } from "./support/static-server.ts";
import type { BuildServer } from "./support/static-server.ts";

/** The deployed site to check instead of a local build, such as `https://mearman.github.io/motes/`; CI sets it after each Pages deployment. */
const DEPLOYED = process.env.MOTES_DEPLOYED_URL;
/** The app's build, which the configuration's web server writes before any spec runs. */
const DIST = join(import.meta.dirname, "..", "app", "dist");
/** The models opened offline: a plane, a three- and a four-dimensional lattice, agents in continuous space, and the planet. */
const MODELS = ["life", "life-cubic", "life-hypercubic", "flocking", "planet"];
const SEED = 7;
const PYTHON_TICKS = 25;
/** The ticks the system must pass before it is paused: enough to show it ran. */
const MIN_TICKS = 5;
/** A name the TypeScript palette offers only once the language service has read the library declarations the palette worker loads, from the ES2021 promise declarations. */
const TYPESCRIPT_LIBRARY_NAME = "AggregateError";
/** A name the TypeScript palette offers only once the language service has read the engine package's declarations. */
const TYPESCRIPT_ENGINE_NAME = "createWorld";
/** A name the Python palette offers from the model's source, which the Python palette reads. */
const PYTHON_NAME = "alive";
const TICK_PATTERN = /Tick (?<tick>\d+)/u;
/** A worked example whose search is small: nine runs of one valley. */
const PRESET = "reservoir-dam-height";
/** The worked examples the app ships. */
const PRESETS = join(import.meta.dirname, "..", "app", "src", "experiments", "presets.json");
/** The worked example's search as the engine's options, which the shipped example is checked against so the two never drift. */
const PRESET_SEARCH = {
  batchSize: 8,
  budget: 9,
  model: "reservoir-valley",
  objectives: [{ direction: "minimise", name: "floodedArea" }],
  ranges: { damHeight: { max: 8, min: 0 } },
  replicates: 1,
  searcher: { name: "grid" },
  seed: 7,
  shard: { count: 1, index: 1 },
  ticks: 400,
  values: { rain: 0.01, size: 16 },
} as const;
/** The whole visit: the one online load, every route offline, a Python start and a search. */
const TEST_MS = 900_000;
const VIEW_MS = 60_000;

/**
 * The digest of a registered model's snapshot after a run in the engine in Node, which the Python source must reproduce in Pyodide.
 * @param id - The model.
 * @returns The digest.
 */
function registeredDigest(id: string): string {
  using world = createModelWorld(id, {}, SEED);
  world.run(PYTHON_TICKS);

  return fnv1a64(world.serialise());
}

/**
 * The rows of the worked example's log, from its search run in order in Node.
 * @returns The rows the app's download must hold, each link matched by any text.
 */
function presetRows(): unknown[] {
  const shipped: unknown = JSON.parse(readFileSync(PRESETS, "utf8"));
  expect(shipped).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ experiment: expect.objectContaining(PRESET_SEARCH), id: PRESET }),
    ]),
  );
  const search = createSearch(PRESET_SEARCH);
  const log: readonly EvaluationRecord[] = (() => {
    try {
      while (!search.done) {
        search.runBatch();
      }

      return search.outcome().log;
    } finally {
      search[Symbol.dispose]();
    }
  })();

  return log.map((record) => ({
    candidate: record.candidate.id,
    index: record.candidate.id * PRESET_SEARCH.replicates + record.replicate,
    link: expect.any(String),
    metrics: record.metrics,
    parameters: record.candidate.values,
    replicate: record.replicate,
    seed: record.seed,
  }));
}

/**
 * Opens an address in a new document, so it is loaded from the service worker's caches and not from the page already open. The page open before is left by way of a blank page, so the loads it still has in flight are cancelled by that departure, which the fault watch counts as the page moving on, and the new document's load cancels nothing of the old one's.
 * @param page - The page.
 * @param watch - The fault watch, which leaves the old document.
 * @param hash - The route.
 */
async function openFresh(page: Page, watch: FaultWatch, hash: string): Promise<void> {
  const url = new URL(hash, page.url()).href;
  await watch.leave();
  await page.goto(url);
  expect(await controlled(page)).toBe(true);
}

/**
 * Opens a model, checks it draws, and steps it once.
 * @param page - The page.
 * @param watch - The fault watch.
 * @param id - The model.
 */
async function stepModel(page: Page, watch: FaultWatch, id: string): Promise<void> {
  const title = listModels().find((model) => model.id === id)?.title;
  if (title === undefined) {
    throw new Error(`no model ${id}`);
  }
  await openFresh(page, watch, `#/model/${id}`);
  await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible({
    timeout: VIEW_MS,
  });
  await expect(page.getByTestId("metrics")).toContainText("Tick 0", { timeout: VIEW_MS });
  // The world (a slice, or a box or globe where the browser draws one) shows once the runner has drawn its first frame, and a step sent before then is not taken.
  await expect(
    page.getByRole("img", { name: / at tick \d+$/u }).or(page.getByTestId("world-canvas")),
  ).toBeVisible({ timeout: VIEW_MS });
  await page.getByRole("button", { name: "Step" }).click();
  await expect(page.getByTestId("metrics")).toContainText("Tick 1");
}

/**
 * Shows the model's source in a language and checks the code and the blocks are drawn.
 * @param page - The model's page.
 * @param language - The language's option in the language switch.
 * @param value - The editor's language value.
 */
async function showSource(page: Page, language: string, value: string): Promise<void> {
  const source = page.getByRole("region", { name: "Model source" });
  await source
    .getByRole("radiogroup", { name: "Source language" })
    .getByText(language, { exact: true })
    .click();
  const editor = source.getByRole("region", { name: "Model editor" });
  await expect(editor).toHaveAttribute("data-language", value, { timeout: VIEW_MS });
  await expect(editor.getByTestId("editor-status")).toHaveText("No syntax errors", {
    timeout: VIEW_MS,
  });
  await expect(page.locator(".blocklyDraggable").first()).toBeVisible();
}

test("after one visit, every route, a model, a Python model and an experiment work with the network cut", async ({
  browserName,
  context,
  page,
}) => {
  test.setTimeout(TEST_MS);
  const server: BuildServer | undefined =
    DEPLOYED === undefined ? await serveBuild(DIST) : undefined;
  try {
    const base = DEPLOYED ?? server?.origin;
    if (base === undefined) {
      throw new Error("no address to check");
    }
    const watch = await watchFaults(context, page, new URL(base).origin);

    // The one visit, in a context with nothing stored: the app caches everything it needs and says so.
    await page.goto(base);
    await offlineReady(page, watch);

    server?.cut();
    await cutNetwork(context, browserName);

    await test.step("the gallery", async () => {
      await openFresh(page, watch, "#/");
      await expect(page.getByRole("heading", { name: "Models" })).toBeVisible({ timeout: VIEW_MS });
      await expect(page.getByTestId("offline-status")).toHaveAttribute("data-offline", "ready", {
        timeout: VIEW_MS,
      });
    });

    await test.step("every model shown and stepped", async () => {
      await MODELS.reduce(async (previous, id) => {
        await previous;
        await stepModel(page, watch, id);
      }, Promise.resolve());
    });

    await test.step("a model run and its source in TypeScript and Python", async () => {
      // Flocking has no block form yet, so it shows its example source in both languages with the palette.
      await openFresh(page, watch, "#/model/flocking");
      // A step or a play sent before the runner has drawn its first frame is not taken, so the run waits for the world; the run controls hold still as the frame arrives (the layout check holds them so).
      await expect(page.getByRole("img", { name: / at tick \d+$/u })).toBeVisible({
        timeout: VIEW_MS,
      });
      await page.getByRole("button", { name: "Play" }).click();
      await expect
        .poll(async () =>
          Number(
            TICK_PATTERN.exec((await page.getByTestId("metrics").textContent()) ?? "")?.groups
              ?.tick,
          ),
        )
        .toBeGreaterThan(MIN_TICKS);
      await page.getByRole("button", { name: "Pause" }).click();
      await showSource(page, "TypeScript", "ts");
      await showSource(page, "Python", "py");
    });

    await test.step("the palette fills in both languages from the cached worker and declarations", async () => {
      await showSource(page, "TypeScript", "ts");
      await expectPaletteName(page, TYPESCRIPT_LIBRARY_NAME);
      await expectPaletteName(page, TYPESCRIPT_ENGINE_NAME);
      await showSource(page, "Python", "py");
      await expectPaletteName(page, PYTHON_NAME);
    });

    await test.step("a Python model run in Pyodide", async () => {
      const run = page
        .getByRole("region", { name: "Model source" })
        .getByRole("form", { name: "Run in Python" });
      await run.getByLabel("Seed").fill(String(SEED));
      await run.getByLabel("Ticks").fill(String(PYTHON_TICKS));
      await run.getByRole("button", { name: "Run in Python" }).click();
      await expect(run.getByRole("status")).toHaveText(
        `Tick ${String(PYTHON_TICKS)}, snapshot digest ${registeredDigest("flocking")}`,
        { timeout: READY_MS },
      );
    });

    await test.step("the experiments and a worked example run on the worker pool", async () => {
      await openFresh(page, watch, "#/experiments");
      // The side panel's model list links the Reservoir valley model too, so the worked example's card is found in the page.
      await expect(
        page.getByRole("main").getByRole("link", { name: /Reservoir valley/u }),
      ).toBeVisible({ timeout: VIEW_MS });
      await openFresh(page, watch, `#/experiments/example/${PRESET}`);
      await page.getByRole("button", { name: "Run the search" }).click();
      await expect(page.getByRole("status").filter({ hasText: "Done." })).toBeVisible({
        timeout: READY_MS,
      });
      const downloading = page.waitForEvent("download");
      await page.getByRole("button", { name: "Download the log (JSON lines)" }).click();
      const written = readFileSync(await (await downloading).path(), "utf8");
      const rows: unknown[] = written
        .trimEnd()
        .split("\n")
        .map((line): unknown => JSON.parse(line));
      expect(rows).toEqual(presetRows());
    });

    // No request reached the cut server but the browser's own checks for a new service worker: everything came from the service worker's caches.
    if (server !== undefined) {
      expect(
        server
          .refused()
          .filter((path) => !NEVER_CACHED.some(({ pattern }) => pattern.test(path.slice(1)))),
      ).toEqual([]);
    }
    expect(watch.faults).toEqual({ errors: [], failed: [], foreign: [] });
  } finally {
    await server?.close();
  }
});
