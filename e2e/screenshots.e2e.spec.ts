import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import type { Page } from "@playwright/test";
import { waitForBlocksWhole } from "./support/blocks-whole.ts";
import { CODE_HEADINGS, codeLink } from "./support/code-links.ts";
import { moveSource } from "./support/dock.ts";
import { READY_MS } from "./support/offline.ts";
import { settleColours } from "./support/settle.ts";
import { SCREENSHOT_DIRECTORY } from "./support/screenshots.ts";
import { VIEWS, showOnly, showView, viewControl } from "./support/views.ts";

const SCHEMES = ["light", "dark"] as const;
/** A phone and a wide desktop: the two ends of the layouts a reviewer reads. */
const WINDOWS = [
  { height: 800, width: 375 },
  { height: 900, width: 1440 },
] as const;
/** The source panel's views a capture shows: TypeScript alone, Python alone, or blocks, TypeScript and Python together (on a phone, which shows one view at a time, the switcher with the blocks). */
type SourceShown = "python" | "split" | "typescript";
/** What a page is photographed with beyond its heading: a world (`world: true`) is photographed only once it has drawn a frame, which the heading does not wait for; `source` opens the source panel in those views; `axis` waits for the slider of a hypercube's fourth axis. */
interface Capture {
  readonly axis?: true;
  readonly hash: string;
  readonly heading: string;
  readonly name: string;
  readonly source?: SourceShown;
  readonly world?: true;
}
/** Every kind of page the address can name, by a route that opens it and the heading that shows it has drawn. */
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
  { hash: "#/experiments", heading: "Experiments", name: "experiments" },
  {
    hash: "#/experiments/example/predator-prey-coexistence",
    heading: "Experiment: Predator and prey",
    name: "worked-example",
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
/** A lazily loaded page on a loaded machine is slow to show its heading; this only guards against a hang. */
const PAGE_OPEN_MS = 60_000;
/** The width below which the workbench collapses its docks to tabs, as `e2e/dock.e2e.spec.ts` reads it. */
const PHONE_PX = 768;

for (const window of WINDOWS) {
  for (const scheme of SCHEMES) {
    for (const route of PAGES) {
      test(`${route.name} at ${String(window.width)} wide in the ${scheme} scheme is photographed`, async ({
        page,
      }, info) => {
        await page.emulateMedia({ colorScheme: scheme });
        await page.setViewportSize(window);
        await page.goto(`/${route.hash}`);
        await expect(
          page.getByRole("heading", { exact: true, level: 1, name: route.heading }),
        ).toBeVisible({ timeout: PAGE_OPEN_MS });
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
          // The source is ready once its document has loaded, but its blocks are drawn a hat at a time and hidden until whole; a capture taken before then is a blank workspace, so the wait fails the page rather than photographing it.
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
        if (route.source !== undefined) {
          await openSource(page, route.source, window.width);
        }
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
  if (shown === "typescript" || shown === "python") {
    await showOnly(page, shown === "python" ? "Python" : "TypeScript");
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
