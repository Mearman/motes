import { expect } from "@playwright/test";
import { attachIfFailed, observe, test as base } from "./support/stall-diagnostics.ts";
import type { Collector } from "./support/stall-diagnostics.ts";
import type { Page } from "@playwright/test";
import { createModelWorld, listModels } from "@mearman/motes-wasm";
import { decodeState, deflateCodec, encodeState, fnv1a64 } from "../src/web/index.ts";
import type { ViewerState } from "../src/web/index.ts";
import { bitsOf, readBaselines } from "../test/support/baselines.ts";
import type { Baseline } from "../test/support/baselines.ts";
import { showOnly, typeProblems, viewFrame } from "./support/views.ts";
import type { View } from "./support/views.ts";
import { pythonBudgetMs, pythonWork } from "./support/python-budget.ts";

/** The tag that keeps this check out of the engine shards of the rest of the suite, which run it in jobs of their own (`.github/workflows/ci.yml`). */
const EVERY_MODEL = "@every-model";
const PREFIX = "#/run/";
/** How long the address may take to follow the system: it is rewritten after a short pause in changes. */
const ADDRESS_MS = 10_000;
/** The views of a model's document, in the editor's order. */
const SHOWN: readonly View[] = ["Blocks", "TypeScript", "Python"];

/** The page every check of a worker shares, with what reads it when a check stalls. */
interface Shared {
  readonly page: Page;
  readonly diagnostics: Collector;
}

/**
 * One page for every model a worker checks. Starting Pyodide and installing the engine in a fresh page costs far more than the rest of a model's check, and the page keeps its Python worker for as long as it lives, so a page per model paid that start thirty-odd times a shard. A model's page is reached by its route, as a person moves between models, and each check starts from that route's own state. The page is not the fixture `page`, so it is observed here, and a check that does not end as expected carries what the page and its workers were doing.
 */
const test = base.extend<{ stalls: undefined }, { shared: Shared }>({
  shared: [
    async ({ browser }, use, workerInfo) => {
      const { baseURL, userAgent, viewport } = workerInfo.project.use;
      const context = await browser.newContext({
        ...(baseURL === undefined ? {} : { baseURL }),
        ...(userAgent === undefined ? {} : { userAgent }),
        ...(viewport === undefined ? {} : { viewport }),
      });
      const page = await context.newPage();
      await use({ diagnostics: await observe(page), page });
      await context.close();
    },
    { scope: "worker" },
  ],
  // Attaches at the end of each check, while the shared page is still open to be read.
  stalls: [
    async ({ shared }, use, testInfo) => {
      await use(undefined);
      await attachIfFailed(testInfo, shared.diagnostics);
    },
    { auto: true },
  ],
});

/** The committed Rust baselines, by model: one test is made per registered model, so a model with no baseline fails here rather than going unchecked. */
const BASELINES = readBaselines();
/** Every registered model, each of which has a document, so none is left out of the blocks. */
const REGISTERED = listModels();

/**
 * The state an address holds, read with the library's own decoder.
 * @param url - The page's address.
 * @returns The state, or `undefined` before the address holds a run.
 */
async function stateOf(url: string): Promise<ViewerState | undefined> {
  const { hash } = new URL(url);

  return hash.startsWith(PREFIX) ? decodeState(hash.slice(PREFIX.length), deflateCodec) : undefined;
}

/** A run of a registered model in Node: what the page's world is compared with. */
interface Run {
  readonly id: string;
  readonly seed: number;
  readonly ticks: number;
  readonly values: ViewerState["values"];
  /** Whether the world's metrics are read after the run, as the stage reads them for its plot: reading a generated field realises its chunks, which the snapshot records, so the stage's digest is of a world read so. */
  readonly readMetrics: boolean;
}

/**
 * The digest of a registered model's snapshot after a run, computed in Node by the WebAssembly engine.
 * @param run - The run.
 * @returns The digest.
 */
function registeredDigest(run: Readonly<Run>): string {
  using world = createModelWorld(run.id, run.values, run.seed);
  world.run(run.ticks);
  if (run.readMetrics) {
    world.metrics();
  }

  return fnv1a64(world.serialise());
}

/**
 * Checks that the WebAssembly engine, the reference the page is compared with, reaches the committed Rust baseline's metrics at the baseline's seed and ticks, so the page is held to the baseline and not only to the engine.
 * @param id - The model.
 * @param baseline - Its committed baseline.
 */
function expectReferenceIsBaseline(id: string, baseline: Baseline): void {
  using world = createModelWorld(id, {}, baseline.seed);
  world.run(baseline.ticks);
  expect(
    Object.fromEntries(
      Object.entries(world.metrics()).map(([name, value]) => [name, bitsOf(value)]),
    ),
  ).toEqual(baseline.metrics);
}

/**
 * Shows one view alone and checks it holds source with no error marked on it.
 * @param page - The model's page.
 * @param view - The view.
 */
async function expectSourceWithoutErrors(page: Page, view: View): Promise<void> {
  await showOnly(page, view);
  const frame = viewFrame(page, view);
  if (view === "Blocks") {
    // Every model has a document, so a model whose Blocks view draws no blocks fails here.
    expect(await frame.locator(".blocklyDraggable").count()).toBeGreaterThan(0);
    await expect(frame.locator(".blocklyWarningIcon")).toHaveCount(0);

    return;
  }
  expect(((await frame.getByRole("textbox", { name: view }).textContent()) ?? "").trim()).not.toBe(
    "",
  );
  // The editor draws only the lines in its window, so its marks miss a problem further down: the count of the whole document's diagnostics is read from the view, once its type check has ended.
  if (view === "TypeScript") {
    expect(await typeProblems(page)).toBe(0);
  }
  await expect(frame.locator("[data-diagnostics]")).toHaveAttribute("data-diagnostics", "0");
  await expect(frame.locator(".cm-lintRange-error")).toHaveCount(0);
}

for (const { id, title } of REGISTERED) {
  test(
    `opens the ${id} model with its source in the blocks, TypeScript and Python, and its stage and its Python run in Pyodide reach the Rust model's digest`,
    { tag: EVERY_MODEL },
    async ({ shared: { page } }) => {
      const baseline = BASELINES[id];
      if (baseline === undefined) {
        throw new Error(`models.json has no baseline of ${id}`);
      }
      // The whole check is bounded by the Python run's budget, which follows the model's work, and the address's wait.
      const pythonMs = pythonBudgetMs(pythonWork(id, baseline));
      test.setTimeout(pythonMs + ADDRESS_MS);
      expectReferenceIsBaseline(id, baseline);
      const errors: string[] = [];
      const collect = (error: Error): void => {
        errors.push(error.message);
      };
      page.on("pageerror", collect);

      await page.goto(`./#/model/${id}`);
      // The route changes without a page load, so the previous model stays drawn until this one's stage replaces it.
      await expect(page.getByRole("heading", { level: 1, name: title, exact: true })).toBeVisible();
      const shown = page.getByRole("status", { name: "Snapshot digest" });
      // One step makes the address hold the run, whose state is then moved to the baseline's tick: the link a person shares.
      await page.getByRole("button", { name: "Step", exact: true }).click();
      await expect
        .poll(
          async () => {
            const held = await stateOf(page.url());

            return held?.model.kind === "id" && held.model.id === id ? held.tick : undefined;
          },
          { timeout: ADDRESS_MS },
        )
        .toBe(1);
      const state = await stateOf(page.url());
      if (state === undefined) {
        throw new Error("the address holds no state");
      }
      const link = await encodeState({ ...state, tick: baseline.ticks }, deflateCodec);
      await page.goto(`./${PREFIX}${link}`);
      await expect(page.getByTestId("metrics")).toContainText(`Tick ${String(baseline.ticks)}`);
      await expect(shown).toHaveText(
        registeredDigest({
          id,
          readMetrics: true,
          seed: state.seed,
          ticks: baseline.ticks,
          values: state.values,
        }),
      );

      // Each view is shown alone, one after another.
      await SHOWN.reduce(async (previous, view) => {
        await previous;
        await expectSourceWithoutErrors(page, view);
      }, Promise.resolve());

      const run = viewFrame(page, "Python").getByRole("form", { name: "Run in Python" });
      await run.getByLabel("Seed").fill(String(baseline.seed));
      await run.getByLabel("Ticks").fill(String(baseline.ticks));
      await run.getByRole("button", { name: "Run in Python" }).click();
      await expect(run.getByRole("status")).toHaveText(
        `Tick ${String(baseline.ticks)}, snapshot digest ${registeredDigest({ id, readMetrics: false, seed: baseline.seed, ticks: baseline.ticks, values: {} })}`,
        { timeout: pythonMs },
      );
      page.off("pageerror", collect);
      expect(errors).toEqual([]);
    },
  );
}
