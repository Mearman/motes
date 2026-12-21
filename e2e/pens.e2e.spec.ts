import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import type { Locator, Page } from "@playwright/test";
import {
  decodeState,
  defaultCamera,
  deflateCodec,
  encodeState,
  ENGINE_MAJOR_VERSION,
} from "../src/web/index.ts";
import { diskTemplates } from "../test/support/documents.ts";
import type { ViewerState, ViewMode, ViewOptions } from "../src/web/index.ts";
import { storeLayout } from "./support/dock.ts";
import { sphereProgram, walkingProgram } from "./support/pen-programs.ts";

// The view mode and the cut are in the side panel's Layers tab; these checks open it there, as a returning visitor who left it there would.
test.beforeEach(async ({ page }) => {
  await storeLayout(page, { active: { left: "layers" } });
});

const PREFIX = "#/run/";
/** The ticks the walkers have stepped when the link opens: across the six-cell torus and over its seam. */
const TICKS = 8;
const SIDE = 6;
/** Opening the page and running a model written as code on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;
/** How long the address may take to follow the view: it is rewritten after a short pause in changes. */
const ADDRESS_MS = 10_000;
/** A lattice's middle along each held axis, where the slice opens. */
const MIDDLE = SIDE / 2;
/** The row the walkers of a box are placed in along each axis after the first two. */
const ROW = 2;
const SCHEMES = ["light", "dark"] as const;
/** The axes of the lattice the box and the three-axis slice draw. */
const BOX_AXES = 3;

/**
 * The link that opens a program at the tick above with a view.
 * @param source - The program.
 * @param view - How the world is shown.
 * @returns The fragment, starting with `#`.
 */
async function link(source: string, view: ViewOptions): Promise<string> {
  const state: ViewerState = {
    engine: ENGINE_MAJOR_VERSION,
    model: { kind: "source", source },
    seed: 1,
    tick: TICKS,
    values: {},
    view,
  };

  return `${PREFIX}${await encodeState(state, deflateCodec, diskTemplates)}`;
}

/**
 * Opens a link and runs its code, which a link to a model written as code waits for.
 * @param page - The page.
 * @param fragment - The link's fragment.
 */
async function open(page: Page, fragment: string): Promise<void> {
  await page.goto(fragment);
  await page
    .getByRole("region", { name: "Model source" })
    .getByRole("button", { exact: true, name: "Run" })
    .click({ timeout: OPEN_MS });
}

/**
 * The view of the slice through the first two axes.
 * @param fixed - Where the cut holds every axis.
 * @returns The view.
 */
function sliceView(fixed: readonly number[]): ViewOptions {
  return { axes: [0, 1], cells: true, fixed, hiddenAgents: [], layer: 0 };
}

/**
 * The view of a three-dimensional mode over the first three axes.
 * @param mode - The mode.
 * @param fixed - Where the cut holds every axis.
 * @returns The view.
 */
function worldView(mode: ViewMode, fixed: readonly number[]): ViewOptions {
  return {
    ...sliceView(fixed),
    world: { axes: [0, 1, 2], camera: defaultCamera(mode), clip: undefined, mode },
  };
}

/**
 * A count a canvas's test hook holds.
 * @param canvas - The canvas.
 * @param name - The hook, without `data-`.
 * @returns The count.
 */
async function hook(canvas: Readonly<Locator>, name: string): Promise<number> {
  return Number(await canvas.getAttribute(`data-${name}`));
}

/**
 * The pixels of the overlay that are not transparent: it draws the strokes and the agents, nothing else.
 * @param page - The page.
 * @returns The count.
 */
async function paintedPixels(page: Page): Promise<number> {
  // The tests are type-checked without the DOM's types, so the page-side code is source text. Every fourth byte of the image is a pixel's alpha.
  const painted: unknown = await page.evaluate(`(() => {
    const canvas = document.querySelector("[data-testid=agent-canvas]");
    const { data } = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height);
    let painted = 0;
    for (let alpha = 3; alpha < data.length; alpha += 4) {
      if (data[alpha] !== 0) {
        painted += 1;
      }
    }
    return painted;
  })()`);

  return Number(painted);
}

/**
 * The view the address holds, decoded with the library's own decoder.
 * @param page - The page.
 * @returns The view.
 */
async function addressView(page: Page): Promise<ViewOptions> {
  const fragment = new URL(page.url()).hash;
  if (!fragment.startsWith(PREFIX)) {
    throw new Error(`the address holds no run: ${fragment}`);
  }

  return (await decodeState(fragment.slice(PREFIX.length), deflateCodec, diskTemplates)).view;
}

for (const scheme of SCHEMES) {
  test(`draws the walkers' strokes on the slice under their marks in the ${scheme} scheme`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await open(page, await link(walkingProgram(2), sliceView([MIDDLE, MIDDLE])));
    const overlay = page.getByTestId("agent-canvas");
    // Each of the six walkers has stepped eight times, so its row holds eight strokes and one more where the seam cuts a step in two.
    await expect
      .poll(async () => hook(overlay, "stroke-count"), { timeout: OPEN_MS })
      .toBe(SIDE * (TICKS + 1));
    await expect(overlay).toHaveAttribute("data-scheme", scheme);
    await expect(overlay).toHaveAttribute(
      "aria-label",
      /Drawing: 54 lines shown from 54 strokes\./u,
    );
    expect(await paintedPixels(page)).toBeGreaterThan(0);
  });
}

test("draws the strokes within half a cell of the cut of a lattice of three axes, and none away from it", async ({
  page,
}) => {
  const program = walkingProgram(BOX_AXES);
  await open(page, await link(program, sliceView([MIDDLE, MIDDLE, ROW])));
  const overlay = page.getByTestId("agent-canvas");
  await expect
    .poll(async () => hook(overlay, "stroke-count"), { timeout: OPEN_MS })
    .toBe(SIDE * (TICKS + 1));
  await open(page, await link(program, sliceView([MIDDLE, MIDDLE, ROW + 1])));
  await expect
    .poll(async () => hook(page.getByTestId("agent-canvas"), "stroke-count"), {
      timeout: OPEN_MS,
    })
    .toBe(0);
});

test("draws the strokes in a box and keeps the box's mode, axes and camera in the address", async ({
  page,
}) => {
  const view = worldView("volume3d", [MIDDLE, MIDDLE, MIDDLE]);
  await open(page, await link(walkingProgram(BOX_AXES), view));
  const canvas = page.getByTestId("world-canvas");
  await expect
    .poll(async () => hook(canvas, "stroke-count"), { timeout: OPEN_MS })
    .toBe(SIDE * (TICKS + 1));
  await expect
    .poll(async () => (await addressView(page)).world?.mode, { timeout: ADDRESS_MS })
    .toBe("volume3d");
  const kept = await addressView(page);
  expect(kept.world?.axes).toEqual([0, 1, 2]);
  expect(kept.world?.camera).toEqual(view.world?.camera);
});

test("draws the strokes on a globe", async ({ page }) => {
  await open(page, await link(sphereProgram(), worldView("globe", [])));
  const canvas = page.getByTestId("world-canvas");
  // Six walkers have each stepped eight times to a neighbouring cell, and a sphere's map and globe split nothing.
  await expect
    .poll(async () => hook(canvas, "stroke-count"), { timeout: OPEN_MS })
    .toBe(SIDE * TICKS);
});

test("draws the strokes on a sphere's map", async ({ page }) => {
  await open(page, await link(sphereProgram(), sliceView([])));
  const overlay = page.getByTestId("agent-canvas");
  await expect
    .poll(async () => hook(overlay, "stroke-count"), { timeout: OPEN_MS })
    .toBeGreaterThanOrEqual(SIDE * TICKS);
});
