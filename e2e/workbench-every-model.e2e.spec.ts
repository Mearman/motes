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
import { Pace, startBeats } from "./support/pace.ts";
import type { Beats } from "./support/pace.ts";
import { PAGE_BEATS, pythonWork, runBeats } from "./support/python-budget.ts";
import { pageReady } from "./support/page-ready.ts";

/** The tag that keeps this check out of the engine shards of the rest of the suite, which run it in jobs of their own (`.github/workflows/ci.yml`). */
const EVERY_MODEL = "@every-model";
const PREFIX = "#/run/";
/** No limit on time, given to every wait here, since each is bounded by the beats that pass meanwhile (`e2e/support/pace.ts`): the longest delay a timer can hold. */
const UNTIMED_MS = 2_147_483_647;
/** The views of a model's document, in the editor's order. */
const SHOWN: readonly View[] = ["Blocks", "TypeScript", "Python"];

/** The page every check of a worker shares, with what reads it when a check stalls and the beats its waits are bounded by. */
interface Shared {
  readonly beats: Beats;
  readonly page: Page;
  readonly diagnostics: Collector;
}

/**
 * One page for every model a worker checks. Starting Pyodide and installing the engine in a fresh page costs far more than the rest of a model's check, and the page keeps its Python worker for as long as it lives, so a page per model paid that start thirty-odd times a shard. A model's page is reached by its route, as a person moves between models, and each check starts from that route's own state. The page is not the fixture `page`, so it is observed here, and a check that does not end as expected carries what the page and its workers were doing.
 */
const test = base.extend<{ pace: Pace; stalls: undefined }, { shared: Shared }>({
  shared: [
    async ({ browser }, use, workerInfo) => {
      const { baseURL, userAgent, viewport } = workerInfo.project.use;
      const context = await browser.newContext({
        ...(baseURL === undefined ? {} : { baseURL }),
        ...(userAgent === undefined ? {} : { userAgent }),
        ...(viewport === undefined ? {} : { viewport }),
      });
      context.setDefaultTimeout(UNTIMED_MS);
      context.setDefaultNavigationTimeout(UNTIMED_MS);
      const page = await context.newPage();
      const beats = startBeats();
      await use({ beats, diagnostics: await observe(page), page });
      await beats.stop();
      await context.close();
    },
    { scope: "worker" },
  ],
  // Leaves what each wait took in the report, which is what the allowances are set from.
  pace: async ({ shared }, use, testInfo) => {
    const pace = new Pace(shared.beats);
    await use(pace);
    for (const { allowed, beats, what } of pace.spent()) {
      testInfo.annotations.push({
        description: `${what}: ${String(beats)} of ${String(allowed)}`,
        type: "beats",
      });
    }
  },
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
 * The digest the Python form reports for a run of a registered model from its defaults, computed in Node by the WebAssembly engine.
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
  await showOnly(page, view, UNTIMED_MS);
  const frame = viewFrame(page, view);
  if (view === "Blocks") {
    // Every model has a document, so a model whose Blocks view draws no blocks fails here.
    expect(await frame.locator(".blocklyDraggable").count()).toBeGreaterThan(0);
    await expect(frame.locator(".blocklyWarningIcon")).toHaveCount(0, { timeout: UNTIMED_MS });

    return;
  }
  expect(((await frame.getByRole("textbox", { name: view }).textContent()) ?? "").trim()).not.toBe(
    "",
  );
  // The editor draws only the lines in its window, so its marks miss a problem further down: the count of the whole document's diagnostics is read from the view, once its type check has ended.
  if (view === "TypeScript") {
    expect(await typeProblems(page, UNTIMED_MS)).toBe(0);
  }
  await expect(frame.locator("[data-diagnostics]")).toHaveAttribute("data-diagnostics", "0", {
    timeout: UNTIMED_MS,
  });
  await expect(frame.locator(".cm-lintRange-error")).toHaveCount(0, { timeout: UNTIMED_MS });
}

for (const { id, title } of REGISTERED) {
  test(
    `opens the ${id} model with its source in the blocks, TypeScript and Python, and its stage and its Python run in Pyodide reach the Rust model's digest at every baseline seed`,
    { tag: EVERY_MODEL },
    async ({ pace, shared: { page } }) => {
      const baseline = baselineOf(BASELINES, id);
      const further = seededBaselinesOf(SEEDED, id).filter(({ seed }) => seed !== baseline.seed);
      // Every wait below is bounded by beats, so the check as a whole has no limit of its own on time. A run is given its start and its work at each seed: the work counts cells and agents, and the cost of a model's Python rules per cell differs between the models by orders of magnitude, so a run of a light model with costly rules is covered by the start rather than by its work.
      test.setTimeout(0);
      expectReferenceIsBaseline(id, baseline);
      for (const seeded of further) {
        expectReferenceIsBaseline(id, seeded);
      }
      // Computed before the waits, since the engine runs in this process and holds up what counts their beats.
      const digest = pythonFormDigest(id, baseline);
      const furtherRuns = further.map((seeded) => ({
        ...seeded,
        pythonDigest: pythonFormDigest(id, seeded),
      }));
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
          .poll(async () => (await probe()).status, { timeout: UNTIMED_MS })
          .not.toBe("pending");
        const settled = await probe();

        return settled.status === "2d"
          ? { colours: settled.colours, variation: settled.variation }
          : null;
      };

      const shown = page.getByRole("status", { name: "Digest" });
      const { state, tickOneCanvas } = await pace.within(
        "opening the model",
        PAGE_BEATS,
        async () => {
          await page.goto(`./#/model/${id}`);
          // The route changes without a page load, so the previous model stays drawn until this one's stage replaces it.
          await pageReady(page, title, UNTIMED_MS);
          // One step makes the address hold the run, whose state is then moved to the baseline's tick: the link a person shares.
          await page.getByRole("button", { name: "Step", exact: true }).click();
          await expect
            .poll(
              async () => {
                const held = await stateOf(page.url());

                return held?.model.kind === "id" && held.model.id === id ? held.tick : undefined;
              },
              { timeout: UNTIMED_MS },
            )
            .toBe(1);
          const canvas = await measureStageCanvas(1);
          const held = await stateOf(page.url());
          if (held === undefined) {
            throw new Error("the address holds no state");
          }

          return { state: held, tickOneCanvas: canvas };
        },
      );
      // The stage reads its metrics for the plot, as the baseline's snapshot was taken after them.
      expect(state.seed).toBe(baseline.seed);

      /**
       * Opens the stage at a baseline's seed and tick by the link a person shares, and checks it reaches the baseline.
       * @param run - The baseline.
       */
      const stageReaches = async (run: Readonly<Baseline>): Promise<void> => {
        const link = await encodeState(
          { ...state, seed: run.seed, tick: run.ticks },
          deflateCodec,
          diskTemplates,
        );
        // The engine's run of the stage does the work of the Python run without Python's cost, so the Python run's allowance covers it.
        await pace.within(
          `the stage's run at seed ${String(run.seed)}`,
          runBeats(pythonWork(id, run)),
          async () => {
            await page.goto(`./${PREFIX}${link}`);
            await expect(page.getByTestId("metrics")).toContainText(`Tick ${String(run.ticks)}`, {
              timeout: UNTIMED_MS,
            });
            await expect(shown).toHaveText(run.digest, { timeout: UNTIMED_MS });
          },
        );
      };

      /**
       * Runs the model in Python from the form at a baseline's seed and ticks, and checks the digest it reports.
       * @param run - The baseline.
       * @param expected - The digest the form reports.
       */
      const pythonReaches = async (run: Readonly<Baseline>, expected: string): Promise<void> => {
        await pace.within(
          `the Python run at seed ${String(run.seed)}`,
          runBeats(pythonWork(id, run)),
          async () => {
            const form = viewFrame(page, "Python").getByRole("form", { name: "Run in Python" });
            await form.getByLabel("Seed").fill(String(run.seed));
            await form.getByLabel("Ticks").fill(String(run.ticks));
            await form.getByRole("button", { name: "Run in Python" }).click();
            await expect(form.getByRole("status")).toHaveText(
              `Ran to tick ${String(run.ticks)} (digest ${expected})`,
              { timeout: UNTIMED_MS },
            );
          },
        );
      };

      await stageReaches(baseline);
      const baselineCanvas = await pace.within("drawing the stage", PAGE_BEATS, async () =>
        measureStageCanvas(baseline.ticks),
      );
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
        await pace.within(`the ${view} view`, PAGE_BEATS, async () =>
          expectSourceWithoutErrors(page, view),
        );
      }, Promise.resolve());

      await pythonReaches(baseline, digest);

      // At each further seed the link a person shares opens the stage there, and the Python form runs there; the views hold the same source at any seed, so they are read once above.
      await furtherRuns.reduce(async (previous, seeded) => {
        await previous;
        await test.step(`the stage and the Python run at seed ${String(seeded.seed)}`, async () => {
          await stageReaches(seeded);
          await pace.within("the Python view again", PAGE_BEATS, async () =>
            showOnly(page, "Python", UNTIMED_MS),
          );
          await pythonReaches(seeded, seeded.pythonDigest);
        });
      }, Promise.resolve());
      page.off("pageerror", collect);
      expect(errors).toEqual([]);
    },
  );
}
