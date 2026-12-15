import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { waitForBlocksWhole } from "./support/blocks-whole.ts";
import { settleColours } from "./support/settle.ts";
import { SCREENSHOT_DIRECTORY } from "./support/screenshots.ts";

const SCHEMES = ["light", "dark"] as const;
/** A phone and a wide desktop: the two ends of the layouts a reviewer reads. */
const WINDOWS = [
  { height: 800, width: 375 },
  { height: 900, width: 1440 },
] as const;
/** Every kind of page the address can name, by a route that opens it and the heading that shows it has drawn; a page with a world (`world: true`) is also photographed only once the world has drawn a frame, which the heading does not wait for. */
const PAGES = [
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
  { hash: "#/experiments", heading: "Experiments", name: "experiments" },
  {
    hash: "#/experiments/example/predator-prey-coexistence",
    heading: "Experiment: Predator and prey",
    name: "worked-example",
  },
  { hash: "#/experiments/model/life", heading: "Experiment: Game of Life", name: "new-experiment" },
  { hash: "#/nowhere", heading: "Page not found", name: "not-found" },
] as const;
/** A lazily loaded page on a loaded machine is slow to show its heading; this only guards against a hang. */
const PAGE_OPEN_MS = 60_000;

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
        if ("world" in route) {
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
