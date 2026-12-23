import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import type { Page } from "@playwright/test";
import { FIRST_FRAME } from "../app/src/editor/framing.ts";
import { PANES_PX } from "../app/src/workbench/sizes.ts";
import { storeLayout } from "./support/dock.ts";
import { showView } from "./support/views.ts";

/** The windows whose Source panel is narrowest for the blocks: a large laptop, where the stage keeps its least width beside the source, and a phone, where the source takes the window alone. */
const WINDOWS = [
  { height: 900, name: "1440x900", width: 1440 },
  { height: 812, name: "375x812", width: 375 },
] as const;
/** How long the model may take to build and draw its blocks: this only guards against a hang. */
const DRAW_MS = 60_000;
/** How far in pixels a block may sit past the edge of the workspace for rounding. */
const EDGE_PX = 1;
/** How far the measured scale may sit below the least first-frame scale, for rounding in the transform. */
const SCALE_TOLERANCE = 0.01;
/** The most times opening a model may draw one block's outline: once, from the layout it ends with, however many widths fitting it tried. */
const DRAWS_PER_OPEN = 1;
/** Run before the page's own scripts: counts each time a block's outline is drawn, by the path it sets, against that outline. Strings, as the e2e checks are compiled without the DOM's types. */
const COUNT_DRAWS = `(() => {
  const draws = new WeakMap();
  window.motesOutlineDraws = draws;
  const setAttribute = Element.prototype.setAttribute;
  Element.prototype.setAttribute = function (name, value) {
    if (name === "d" && this.classList.contains("blocklyPath")) draws.set(this, (draws.get(this) ?? 0) + 1);
    return setAttribute.call(this, name, value);
  };
})()`;

/**
 * The gallery's models, by their address in the app, for a check that opens each in turn on one page, with the check's time limit set to one {@link DRAW_MS} for each model and one for the gallery: each wait in a visit is bounded by its own, so the limit only stops a check that keeps making progress short of the last model on a slow machine from running on without end.
 * @param page - A page.
 * @returns Each model's address.
 */
async function everyModel(page: Page): Promise<string[]> {
  await page.goto("/");
  await expect(page.getByRole("main").getByRole("link").first()).toBeVisible({ timeout: DRAW_MS });
  // Strings, as the e2e checks are compiled without the DOM's types.
  const found: unknown = await page.evaluate(
    "[...new Set([...document.querySelectorAll('main a[href^=\"#/model/\"]')].map((link) => link.getAttribute('href')))]",
  );
  if (!Array.isArray(found) || found.length === 0) {
    throw new Error("the gallery lists no models");
  }
  const models = found.map(String);
  test.setTimeout(DRAW_MS * (models.length + 1));

  return models;
}

/**
 * Opens a model's blocks in the Source panel: docked beside the stage where the window holds the workbench's panes, the Source view of a phone otherwise, and waits until the workspace has drawn this model's document and framed it.
 * @param page - The page, its window already sized.
 * @param href - The model's address.
 * @param narrow - Whether the window shows one pane at a time.
 */
async function openBlocks(page: Page, href: string, narrow: boolean): Promise<void> {
  const id = href.slice(href.lastIndexOf("/") + 1);
  await page.goto(`/${href}`);
  if (narrow) {
    await page
      .getByRole("radiogroup", { name: "Show" })
      .getByText("Source", { exact: true })
      .click();
  }
  await showView(page, "Blocks");
  // The route changes without a page load, so the previous model's blocks are still drawn until this model's replace them: wait for the workspace that has drawn this model's document.
  await expect(page.locator(`[data-document="${id}"][data-ready="true"]`)).toBeAttached({
    timeout: DRAW_MS,
  });
  // The blocks are framed once the workspace has a width, which a view shown after the draw gets a frame later.
  await expect
    .poll(async () => scaleOf(page), { timeout: DRAW_MS })
    .toBeGreaterThanOrEqual(FIRST_FRAME.minScale - SCALE_TOLERANCE);
}

/**
 * The scale the workspace draws its blocks at.
 * @param page - A page showing the blocks.
 * @returns The scale, 0 before the canvas is drawn.
 */
async function scaleOf(page: Page): Promise<number> {
  return Number(
    await page.evaluate(`(() => {
      const canvas = document.querySelector('[data-ready="true"] .blocklySvg > .blocklyWorkspace > .blocklyBlockCanvas');
      const transform = canvas === null ? null : canvas.getAttribute("transform");
      const found = transform === null ? null : /scale\\(([0-9.]+)\\)/u.exec(transform);
      return found === null ? 0 : Number(found[1]);
    })()`),
  );
}

/**
 * The blocks of the first screen whose right edge lies past the visible workspace's: each block drawn in the workspace's height, measured by its own outline (which spans its row, the blocks in its sockets included), against the right edge of the area beside the toolbox.
 * @param page - A page showing a model's framed blocks.
 * @returns Each such block's type and how far past the edge it ends, in pixels.
 */
async function pastRight(page: Page): Promise<readonly string[]> {
  const found: unknown = await page.evaluate(`(() => {
    const host = document.querySelector('[data-ready="true"]');
    const svg = host.querySelector(".blocklySvg").getBoundingClientRect();
    const canvas = host.querySelector(".blocklySvg > .blocklyWorkspace > .blocklyBlockCanvas");
    return [...canvas.querySelectorAll(".blocklyBlock")].flatMap((block) => {
      const rect = block.querySelector(":scope > .blocklyPath").getBoundingClientRect();
      const shown = rect.top < svg.bottom && rect.bottom > svg.top;
      const past = Math.round(rect.right - svg.right);
      const type = [...block.classList].find((name) => name.startsWith("motes_")) ?? "block";
      return shown && past > ${String(EDGE_PX)} ? [type + " ends " + String(past) + " px past"] : [];
    });
  })()`);
  if (!Array.isArray(found)) {
    throw new TypeError("the block view did not draw a program to measure");
  }

  return found.map(String);
}

/**
 * The blocks of the program whose outline was drawn more often than opening a model needs.
 * @param page - A page showing a model's framed blocks, its draws counted by {@link COUNT_DRAWS}.
 * @returns Each such block's type and how many times its outline was drawn.
 */
async function drawnOften(page: Page): Promise<readonly string[]> {
  const found: unknown = await page.evaluate(`(() => {
    const canvas = document.querySelector('[data-ready="true"] .blocklySvg > .blocklyWorkspace > .blocklyBlockCanvas');
    return [...canvas.querySelectorAll(".blocklyBlock")].flatMap((block) => {
      const draws = window.motesOutlineDraws.get(block.querySelector(":scope > .blocklyPath")) ?? 0;
      const type = [...block.classList].find((name) => name.startsWith("motes_")) ?? "block";
      return draws > ${String(DRAWS_PER_OPEN)} ? [type + " drawn " + String(draws) + " times"] : [];
    });
  })()`);
  if (!Array.isArray(found)) {
    throw new TypeError("the block view did not draw a program to count");
  }

  return found.map(String);
}

/**
 * The pairs of stacks whose hats' outlines lie over each other.
 * @param page - A page showing a model's framed blocks.
 * @returns Each such pair, by their types.
 */
async function overlappingStacks(page: Page): Promise<readonly string[]> {
  const found: unknown = await page.evaluate(`(() => {
    const canvas = document.querySelector('[data-ready="true"] .blocklySvg > .blocklyWorkspace > .blocklyBlockCanvas');
    const stacks = [...canvas.querySelectorAll(":scope > .blocklyBlock")].map((block) => ({
      box: block.querySelector(":scope > .blocklyPath").getBoundingClientRect(),
      type: [...block.classList].find((name) => name.startsWith("motes_")) ?? "block",
    }));
    return stacks.flatMap((one, index) =>
      stacks.slice(index + 1).flatMap((other) => {
        const across = Math.min(one.box.right, other.box.right) - Math.max(one.box.left, other.box.left);
        const down = Math.min(one.box.bottom, other.box.bottom) - Math.max(one.box.top, other.box.top);
        return across > ${String(EDGE_PX)} && down > ${String(EDGE_PX)} ? [one.type + " is over " + other.type] : [];
      }),
    );
  })()`);
  if (!Array.isArray(found)) {
    throw new TypeError("the block view did not draw a program to measure");
  }

  return found.map(String);
}

for (const window of WINDOWS) {
  test(`every model's first screen of blocks fits the Source panel's width at ${window.name} at the readable first-frame scale, each block drawn no more than its fitting needs`, async ({
    page,
  }) => {
    await page.setViewportSize(window);
    await page.addInitScript(COUNT_DRAWS);
    const narrow = window.width < PANES_PX;
    if (!narrow) {
      // The source docked beside the stage, at the width a first visit gives it.
      await storeLayout(page, {
        active: {},
        bottomOpen: false,
        placement: { source: "right" },
        rightOpen: true,
        side: "model",
        sizes: {},
      });
    }
    const problems = await (
      await everyModel(page)
    ).reduce<Promise<string[]>>(async (previous, href) => {
      const found = await previous;
      await openBlocks(page, href, narrow);

      return [
        ...found,
        ...[
          ...(await pastRight(page)),
          ...(await drawnOften(page)),
          ...(await overlappingStacks(page)),
        ].map((problem) => `${href}: ${problem}`),
      ];
    }, Promise.resolve([]));
    expect(problems).toEqual([]);
  });
}
