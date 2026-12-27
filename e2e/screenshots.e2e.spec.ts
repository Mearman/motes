import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect } from "@playwright/test";
import {
  FAILING_SIDE,
  FAILING_TITLE,
  failingModel,
  FAILS_AFTER,
} from "../test/support/failing-models.ts";
import { test } from "./support/stall-diagnostics.ts";
import type { Page } from "@playwright/test";
import { waitForBlocksWhole } from "./support/blocks-whole.ts";
import { CODE_HEADINGS, codeLink } from "./support/code-links.ts";
import { moveSource } from "./support/dock.ts";
import { openPanel, pressCell } from "./support/floating-steps.ts";
import { READY_MS } from "./support/offline.ts";
import { settleColours } from "./support/settle.ts";
import { SCREENSHOT_DIRECTORY } from "./support/screenshots.ts";
import { pressBlock } from "./support/press-block.ts";
import { openCommandWarning } from "./support/experiment-search.ts";
import { VIEWS, showOnly, showView, viewControl, viewFrame } from "./support/views.ts";
import { pageReady } from "./support/page-ready.ts";

const SCHEMES = ["light", "dark"] as const;
/** A phone and a wide desktop: the two ends of the layouts a reviewer reads. */
const WINDOWS = [
  { height: 800, width: 375 },
  { height: 900, width: 1440 },
] as const;
/** The source panel's views a capture shows: the blocks alone, TypeScript alone, Python alone, or blocks, TypeScript and Python together (on a phone, which shows one view at a time, the switcher with the blocks). */
type SourceShown = "blocks" | "python" | "split" | "typescript";
/** The view a capture of one view shows. */
const ONE_VIEW = { blocks: "Blocks", python: "Python", typescript: "TypeScript" } as const;
/** What a page is photographed with beyond its heading: a world (`world: true`) is photographed only once it has drawn a frame, which the heading does not wait for; `source` opens the source panel in those views; `axis` waits for the slider of a hypercube's fourth axis; `stopped: true` waits for the word that the model failed, which stands where its world would; `reach` does what else the page is named for, once all of that has drawn; `panes: true` is a view a phone, which shows one pane at a time, does not have. */
interface Capture {
  readonly axis?: true;
  readonly hash: string;
  readonly heading: string;
  readonly name: string;
  readonly panes?: true;
  readonly reach?: (page: Page, width: number) => Promise<void>;
  readonly source?: SourceShown;
  readonly stopped?: true;
  readonly world?: true;
}
/** The width below which the workbench collapses its docks to tabs, as `e2e/dock.e2e.spec.ts` reads it. */
const PHONE_PX = 768;
/** The first statement of the Game of Life's rule, as both languages start it. */
const STATEMENT = "neighbours = me.neighbours()";
/** The views the Split button shows: the blocks and one code view. */
const SPLIT_VIEWS = 2;
/** A lazily loaded page on a loaded machine is slow to show its heading; this only guards against a hang. */
const PAGE_OPEN_MS = 60_000;
/** Starting Pyodide and installing the engine in a fresh browser downloads and compiles about fourteen megabytes. */
const PYTHON_START_MS = 180_000;

/**
 * Puts the caret in a statement of the TypeScript, which marks the statement in the views beside it, or on a phone, which shows one view at a time, in the view turned to next.
 * @param page - The model's page, with its source shown.
 * @param width - The window's width in pixels.
 */
async function selectStatement(page: Page, width: number): Promise<void> {
  if (width < PHONE_PX) {
    await showView(page, "TypeScript");
  }
  const editor = page.getByRole("region", { name: "Model editor" });
  await editor
    .getByRole("textbox", { name: "TypeScript" })
    .locator(".cm-line")
    .filter({ hasText: STATEMENT })
    .click();
  if (width < PHONE_PX) {
    await showView(page, "Python");
  }
  await expect(
    editor.getByRole("textbox", { name: "Python" }).locator(".cm-linkedLine"),
  ).toContainText(STATEMENT);
}

/**
 * Traces what the failing rule does in the first cell of its world, up to its second step.
 * @param page - The page of a model whose rule fails at the next tick.
 */
async function traceRule(page: Page): Promise<void> {
  await openPanel(page, "Inspector");
  await pressCell(page, FAILING_SIDE);
  const section = page.getByRole("region", { name: "Trace a rule" });
  await section.getByLabel("Rule").selectOption({ label: "graze" });
  await section.getByRole("button", { name: "Trace the next tick" }).click();
  const steps = section.getByRole("listbox", { name: "Steps of graze" });
  await steps.focus();
  await page.keyboard.press("ArrowDown");
  await expect(steps.getByRole("option").nth(1)).toHaveAttribute("aria-selected", "true");
  await steps.scrollIntoViewIfNeeded();
}

/**
 * Brings into view the line of the source the stage's error is marked on.
 * @param page - The page of a model that stopped, with its source shown as code.
 */
async function showMarkedLine(page: Page): Promise<void> {
  const marked = page
    .getByRole("region", { name: "Model editor" })
    .locator(".cm-lintRange-error")
    .last();
  await marked.scrollIntoViewIfNeeded();
  await expect(marked).toBeInViewport();
}

/**
 * Checks the Python of a model against its stage, and waits for the two to be found identical.
 * @param page - The model's page, with its Python shown.
 */
async function checkPython(page: Page): Promise<void> {
  const form = page.getByRole("form", { name: "Run in Python" });
  await form.getByRole("button", { name: "Check in Python" }).click();
  await expect(form.getByRole("status")).toContainText("Same world as the stage", {
    timeout: PYTHON_START_MS,
  });
  await form.scrollIntoViewIfNeeded();
}

/**
 * Saves a model of the user's own from a template, and goes back to the list that holds it.
 * @param page - The page of the user's models.
 */
async function saveModel(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Start from Game of Life" }).click();
  await expect(page).toHaveURL(/#\/mine\/[\da-f-]+/u);
  await page.goto("/#/mine");
  await expect(page.getByRole("region", { name: "Saved" }).getByRole("link")).toBeVisible();
}

/**
 * Selects the hat the Game of Life's setup hangs from, as a press on it does.
 * @param page - The model's page, with its blocks shown.
 */
async function selectHat(page: Page): Promise<void> {
  const hat = viewFrame(page, "Blocks").locator('[data-id="b/setup"]');
  await pressBlock(page, hat);
  await expect(hat).toHaveClass(/\bblocklySelected\b/u);
}

/** Every kind of page the address can name, by a route that opens it and the heading that shows it has drawn, and each view of a model that no address opens, by what brings it up. */
const PAGES: readonly Capture[] = [
  { hash: "#/", heading: "Models", name: "gallery" },
  { hash: "#/model/life", heading: "Game of Life", name: "model-life", world: true },
  { hash: "#/model/flocking", heading: "Flocking", name: "model-flocking", world: true },
  { hash: "#/model/planet", heading: "Planet", name: "model-globe", world: true },
  {
    hash: "#/model/life-cubic",
    heading: "Life in three dimensions",
    name: "model-cube",
    world: true,
  },
  {
    hash: "#/model/life-hypercubic",
    heading: "Life in four dimensions",
    name: "model-hypercube",
    world: true,
    axis: true,
  },
  {
    hash: "#/model/life",
    heading: "Game of Life",
    name: "model-typescript",
    world: true,
    source: "typescript",
  },
  {
    hash: "#/model/life",
    heading: "Game of Life",
    name: "model-python",
    world: true,
    source: "python",
  },
  {
    hash: "#/model/life",
    heading: "Game of Life",
    name: "model-split",
    world: true,
    source: "split",
  },
  {
    hash: "#/model/hex-trails",
    heading: "Hex trails",
    name: "model-hexagons",
    world: true,
  },
  {
    hash: "#/model/life",
    heading: "Game of Life",
    name: "model-selection",
    world: true,
    source: "split",
    reach: selectStatement,
  },
  {
    hash: "#/model/life",
    heading: "Game of Life",
    name: "model-selected-block",
    world: true,
    source: "blocks",
    reach: selectHat,
  },
  {
    hash: "#/model/life",
    heading: "Game of Life",
    name: "model-two-views",
    panes: true,
    world: true,
    source: "blocks",
    reach: splitViews,
  },
  {
    hash: "#/model/life",
    heading: "Game of Life",
    name: "model-python-check",
    world: true,
    source: "python",
    reach: checkPython,
  },
  {
    hash: await codeLink("typescript", { source: failingModel("rule"), tick: FAILS_AFTER }),
    heading: FAILING_TITLE,
    name: "model-rule-trace",
    world: true,
    reach: traceRule,
  },
  {
    hash: await codeLink("typescript", { source: failingModel("rule") }),
    heading: FAILING_TITLE,
    name: "model-stage-error",
    stopped: true,
  },
  {
    hash: await codeLink("typescript", { source: failingModel("rule") }),
    heading: FAILING_TITLE,
    name: "model-stage-error-source",
    stopped: true,
    source: "typescript",
    reach: showMarkedLine,
  },
  { hash: "#/mine", heading: "My models", name: "my-models", reach: saveModel },
  { hash: "#/new", heading: "My model", name: "new-model", world: true },
  { hash: "#/experiments", heading: "Experiments", name: "experiments" },
  {
    hash: "#/experiments/example/predator-prey-coexistence",
    heading: "Experiment: Predator and prey",
    name: "worked-example",
  },
  {
    hash: "#/experiments/example/predator-prey-coexistence",
    heading: "Experiment: Predator and prey",
    name: "worked-example-command",
    reach: openCommandWarning,
  },
  { hash: "#/experiments/model/life", heading: "Experiment: Game of Life", name: "new-experiment" },
  {
    hash: await codeLink("typescript"),
    heading: CODE_HEADINGS.typescript,
    name: "code-typescript",
  },
  { hash: await codeLink("python"), heading: CODE_HEADINGS.python, name: "code-python" },
  { hash: "#/nowhere", heading: "Page not found", name: "not-found" },
];
/** The offline states the status bar stays in: saved, saved but for Python under data saver, unable to save, or an engine without service workers. */
const OFFLINE_SETTLED = /^(?:deferred|failed|ready|unsupported)$/u;

for (const window of WINDOWS) {
  for (const scheme of SCHEMES) {
    for (const route of PAGES.filter((page) => page.panes !== true || window.width >= PHONE_PX)) {
      test(`${route.name} at ${String(window.width)} wide in the ${scheme} scheme is photographed`, async ({
        page,
      }, info) => {
        await page.emulateMedia({ colorScheme: scheme });
        await page.setViewportSize(window);
        await page.goto(`/${route.hash}`);
        await pageReady(page, route.heading, PAGE_OPEN_MS);
        if (route.world === true) {
          // The heading shows before the world is built and the source's code has loaded; each marks itself when it has, and a page whose marker never appears fails here rather than being photographed as a skeleton.
          await expect(page.locator('[data-world-ready="true"]')).toBeAttached({
            timeout: PAGE_OPEN_MS,
          });
          await expect(page.locator('[data-source-ready="true"]').first()).toBeAttached({
            timeout: PAGE_OPEN_MS,
          });
          await expect(page.locator('[data-source-ready="false"]')).toHaveCount(0, {
            timeout: PAGE_OPEN_MS,
          });
          // The source is ready once its document has loaded, but its blocks are drawn a hat at a time; a capture taken before they are whole is of a blank or a partial workspace, so the wait fails the page rather than photographing it.
          await waitForBlocksWhole(page, PAGE_OPEN_MS);
          const canvas = page.getByTestId("world-canvas");
          if ((await canvas.count()) > 0) {
            await expect(canvas).toHaveAttribute("data-frames", /^[1-9]\d*$/u, {
              timeout: PAGE_OPEN_MS,
            });
          }
        }
        if (route.axis === true) {
          // The fourth axis's slider is drawn with the world's controls: under the world on a phone, and in the side panel's Layers tab on a desktop, which opens on Parameters.
          if (window.width >= PHONE_PX) {
            await page.getByRole("tab", { name: "Layers" }).click();
          }
          await expect(page.getByRole("slider", { name: /Position along w/u })).toBeVisible({
            timeout: PAGE_OPEN_MS,
          });
        }
        if (route.stopped === true) {
          await expect(
            page.getByRole("alert").filter({ hasText: "The model stopped" }),
          ).toBeVisible({ timeout: PAGE_OPEN_MS });
        }
        if (route.source !== undefined) {
          await openSource(page, route.source, window.width);
        }
        await route.reach?.(page, window.width);
        // The status bar tells how far the app is from working offline, which passes through "Preparing offline" and "Saving" while it saves itself; the capture waits for that to settle, so a photograph never records a passing state, and a failure to save fails the capture.
        const offline = page.getByTestId("offline-status");
        await expect(offline).toHaveAttribute("data-offline", OFFLINE_SETTLED, {
          timeout: READY_MS,
        });
        await expect(offline).not.toHaveAttribute("data-offline", "failed");
        await settleColours(page);
        const directory = join(SCREENSHOT_DIRECTORY, info.project.name);
        mkdirSync(directory, { recursive: true });
        await page.screenshot({
          path: join(directory, `${route.name}-${String(window.width)}-${scheme}.png`),
        });
      });
    }
  }
}

/**
 * Shows the source panel in the views a capture is named for, and waits until they are drawn. A phone shows the source in a pane of its own with one view and a switcher; a desktop docks it beside the world, and the split view hides the side panel and moves it to the main area, where blocks, TypeScript and Python fit side by side.
 * @param page - The model's page, whose world and source have loaded.
 * @param shown - The views.
 * @param width - The window's width in pixels.
 * @throws Error when the views a desktop split should show are not all shown, or the blocks are not whole.
 */
async function openSource(page: Page, shown: SourceShown, width: number): Promise<void> {
  const phone = width < PHONE_PX;
  if (phone) {
    await page
      .getByRole("radiogroup", { name: "Show" })
      .getByText("Source", { exact: true })
      .click();
  }
  if (shown !== "split") {
    await showOnly(page, ONE_VIEW[shown]);
  } else if (phone) {
    // One view at a time: the switcher shows the blocks, with the other two a pick away.
    await showView(page, "Blocks");
    await expect(viewControl(page)).toBeVisible();
  } else {
    // The side panel takes the width a third view needs beside the other two, so it is hidden, and the source moves to the main area, which the world otherwise holds.
    await page.getByRole("button", { name: "Hide the side panel" }).click();
    await moveSource(page, "main");
    // One view is turned on after another, since each toggle is read after the one before it has taken effect.
    await VIEWS.reduce(async (previous, view) => {
      await previous;
      await showView(page, view);
    }, Promise.resolve());
    await expect(
      page
        .getByRole("region", { name: "Model editor" })
        .getByRole("group", { name: "Views" })
        .getByRole("button", { pressed: true }),
    ).toHaveText(VIEWS);
  }
  await waitForBlocksWhole(page, PAGE_OPEN_MS);
}

/**
 * Shows the blocks beside the code with the source panel's Split button.
 * @param page - The model's page, with one view of its source shown.
 */
async function splitViews(page: Page): Promise<void> {
  const editor = page.getByRole("region", { name: "Model editor" });
  await editor.getByRole("button", { exact: true, name: "Split" }).click();
  await expect(editor.locator("section")).toHaveCount(SPLIT_VIEWS);
  await waitForBlocksWhole(page, PAGE_OPEN_MS);
}
