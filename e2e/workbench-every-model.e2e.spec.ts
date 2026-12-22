import { expect } from "@playwright/test";
import { attachIfFailed, observe, test as base } from "./support/stall-diagnostics.ts";
import type { Collector } from "./support/stall-diagnostics.ts";
import type { Page } from "@playwright/test";
import { createModelWorld, listModels } from "@mearman/motes-wasm";
import { decodeState, deflateCodec, encodeState, fnv1a64 } from "../src/web/index.ts";
import { diskTemplates } from "../test/support/documents.ts";
import type { ViewerState } from "../src/web/index.ts";
import {
  baselineOf,
  bitsOf,
  readBaselines,
  readSeededBaselines,
  seededBaselinesOf,
} from "../test/support/baselines.ts";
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

/** The committed Rust baselines at the lowest seed, by model: one test is made per registered model, so a model with no baseline fails here rather than going unchecked. */
const BASELINES = readBaselines();
/** The committed Rust baselines at every seed, by model and seed: each model's stage and Python run are compared with them at each further seed too. */
const SEEDED = readSeededBaselines();
/** Every registered model, each of which has a document, so none is left out of the blocks. */
const REGISTERED = listModels();

/**
 * The state an address holds, read with the library's own decoder.
 * @param url - The page's address.
 * @returns The state, or `undefined` before the address holds a run.
 */
async function stateOf(url: string): Promise<ViewerState | undefined> {
  const { hash } = new URL(url);

  return hash.startsWith(PREFIX)
    ? decodeState(hash.slice(PREFIX.length), deflateCodec, diskTemplates)
    : undefined;
}

/**
 * The digest the Python form reports for a run of a registered model from its defaults, computed in Node by the WebAssembly engine. The form reads no metrics before its snapshot, and reading a generated field for a metric realises its chunks, which the snapshot records, so this digest is of a world whose metrics were not read: the stored baseline's digest is taken after them, and the stage's is compared with that.
 * @param id - The model.
 * @param baseline - The baseline whose seed and ticks the run uses.
 * @returns The digest.
 */
function pythonFormDigest(id: string, baseline: Readonly<Baseline>): string {
  using world = createModelWorld(id, {}, baseline.seed);
  world.run(baseline.ticks);

  return fnv1a64(world.serialise());
}

/**
 * Checks that the WebAssembly engine, the reference the page is compared with, reaches the committed Rust baseline's metrics and snapshot digest at the baseline's seed and ticks, so the page is held to the baseline and not only to the engine.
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
  expect(fnv1a64(world.serialise())).toBe(baseline.digest);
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
    `opens the ${id} model with its source in the blocks, TypeScript and Python, and its stage and its Python run in Pyodide reach the Rust model's digest at every baseline seed`,
    { tag: EVERY_MODEL },
    async ({ shared: { page } }) => {
      const baseline = baselineOf(BASELINES, id);
      const further = seededBaselinesOf(SEEDED, id).filter(({ seed }) => seed !== baseline.seed);
      // The whole check is bounded by the Python runs' budgets, which follow the model's work at each seed, and the address's wait at each seed. Each run is given the whole budget the first one is, start included: the work counts cells and agents, and the cost of a model's Python rules per cell differs between the models by orders of magnitude, so a run of a light model with costly rules is covered by the start term rather than by its work.
      const pythonMs = pythonBudgetMs(pythonWork(id, baseline));
      test.setTimeout(
        further.reduce(
          (total, seeded) => total + pythonBudgetMs(pythonWork(id, seeded)) + ADDRESS_MS,
          pythonMs + ADDRESS_MS,
        ),
      );
      expectReferenceIsBaseline(id, baseline);
      for (const seeded of further) {
        expectReferenceIsBaseline(id, seeded);
      }
      const errors: string[] = [];
      const collect = (error: Error): void => {
        errors.push(error.message);
      };
      page.on("pageerror", collect);

      const STAGE_CANVAS_MIN_COLOURS = 1;
      const STAGE_CANVAS_MIN_VARIATION = 0.02;
      type CanvasProbeResult =
        | { readonly status: "pending" }
        | { readonly status: "webgl" }
        | { readonly status: "2d"; readonly colours: number; readonly variation: number };
      const parseCanvasProbe = (value: unknown): CanvasProbeResult => {
        if (typeof value !== "object" || value === null || Array.isArray(value)) {
          return { status: "pending" };
        }
        const status = "status" in value ? value.status : undefined;
        if (status === "webgl") {
          return { status: "webgl" };
        }
        if (
          status === "2d" &&
          "colours" in value &&
          typeof value.colours === "number" &&
          "variation" in value &&
          typeof value.variation === "number"
        ) {
          return { colours: value.colours, status: "2d", variation: value.variation };
        }

        return { status: "pending" };
      };
      const measureStageCanvas = async (
        tick: number,
      ): Promise<{ readonly colours: number; readonly variation: number } | null> => {
        const script = `(async () => {
          const pane = document.querySelector('[aria-label="Model pane"]');
          if (!pane) return { status: "pending" };
          const imgCanvas = pane.querySelector('canvas[role="img"]');
          const canvas = imgCanvas ?? pane.querySelector('canvas');
          if (!(canvas instanceof HTMLCanvasElement) || canvas.width === 0 || canvas.height === 0) {
            return { status: "pending" };
          }
          if (canvas.getAttribute("role") === "img") {
            const label = canvas.getAttribute("aria-label") ?? "";
            if (!label.endsWith("at tick " + ${JSON.stringify(String(tick))})) {
              return { status: "pending" };
            }
          }
          await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          const ctx = canvas.getContext("2d");
          if (!ctx) return { status: "webgl" };
          const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
          const counts = new Map();
          const total = canvas.width * canvas.height;
          for (let i = 0; i < data.length; i += 4) {
            const key = data[i] + "," + data[i + 1] + "," + data[i + 2] + "," + data[i + 3];
            counts.set(key, (counts.get(key) ?? 0) + 1);
          }
          let dominant = 0;
          for (const count of counts.values()) {
            if (count > dominant) dominant = count;
          }
          return { status: "2d", colours: counts.size, variation: total > 0 ? 1 - dominant / total : 0 };
        })()`;
        const probe = async (): Promise<CanvasProbeResult> =>
          parseCanvasProbe(await page.evaluate(script));
        await expect
          .poll(async () => (await probe()).status, { timeout: ADDRESS_MS })
          .not.toBe("pending");
        const settled = await probe();

        return settled.status === "2d"
          ? { colours: settled.colours, variation: settled.variation }
          : null;
      };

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
      const tickOneCanvas = await measureStageCanvas(1);
      const state = await stateOf(page.url());
      if (state === undefined) {
        throw new Error("the address holds no state");
      }
      const link = await encodeState(
        { ...state, tick: baseline.ticks },
        deflateCodec,
        diskTemplates,
      );
      await page.goto(`./${PREFIX}${link}`);
      await expect(page.getByTestId("metrics")).toContainText(`Tick ${String(baseline.ticks)}`);
      // The stage reads its metrics for the plot, as the baseline's snapshot was taken after them.
      expect(state.seed).toBe(baseline.seed);
      await expect(shown).toHaveText(baseline.digest);
      const baselineCanvas = await measureStageCanvas(baseline.ticks);
      const stageCanvases = [tickOneCanvas, baselineCanvas].filter(
        (spread): spread is { readonly colours: number; readonly variation: number } =>
          spread !== null,
      );
      if (stageCanvases.length > 0) {
        const bestCanvas = stageCanvases.reduce((strongest, candidate) =>
          candidate.variation > strongest.variation ? candidate : strongest,
        );
        expect(bestCanvas.colours, `${id} stage canvas colours`).toBeGreaterThan(
          STAGE_CANVAS_MIN_COLOURS,
        );
        expect(bestCanvas.variation, `${id} stage canvas variation`).toBeGreaterThanOrEqual(
          STAGE_CANVAS_MIN_VARIATION,
        );
      }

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
        `Tick ${String(baseline.ticks)}, snapshot digest ${pythonFormDigest(id, baseline)}`,
        { timeout: pythonMs },
      );

      // At each further seed the link a person shares opens the stage there, and the Python form runs there; the views hold the same source at any seed, so they are read once above.
      await further.reduce(async (previous, seeded) => {
        await previous;
        await test.step(`the stage and the Python run at seed ${String(seeded.seed)}`, async () => {
          const seededLink = await encodeState(
            { ...state, seed: seeded.seed, tick: seeded.ticks },
            deflateCodec,
            diskTemplates,
          );
          await page.goto(`./${PREFIX}${seededLink}`);
          await expect(page.getByTestId("metrics")).toContainText(`Tick ${String(seeded.ticks)}`);
          await expect(shown).toHaveText(seeded.digest);
          await showOnly(page, "Python");
          const seededRun = viewFrame(page, "Python").getByRole("form", { name: "Run in Python" });
          await seededRun.getByLabel("Seed").fill(String(seeded.seed));
          await seededRun.getByLabel("Ticks").fill(String(seeded.ticks));
          await seededRun.getByRole("button", { name: "Run in Python" }).click();
          await expect(seededRun.getByRole("status")).toHaveText(
            `Tick ${String(seeded.ticks)}, snapshot digest ${pythonFormDigest(id, seeded)}`,
            { timeout: pythonBudgetMs(pythonWork(id, seeded)) },
          );
        });
      }, Promise.resolve());
      page.off("pageerror", collect);
      expect(errors).toEqual([]);
    },
  );
}
