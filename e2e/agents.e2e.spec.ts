import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import type { Page } from "@playwright/test";
import { decodeState, deflateCodec, encodeState, ENGINE_MAJOR_VERSION } from "../src/web/index.ts";
import { diskTemplates } from "../test/support/documents.ts";
import type { ViewOptions } from "../src/web/index.ts";
import { storeLayout } from "./support/dock.ts";

// The layer switches are in the side panel's model view; these checks open it at its Layers tab, as a returning visitor who left it there would.
test.beforeEach(async ({ page }) => {
  await storeLayout(page, { active: { left: "layers" } });
});

/** How long the address may take to follow the view: it is rewritten after a short pause in changes. */
const ADDRESS_MS = 10_000;
const NARROW = { height: 800, width: 320 };
const WIDE = { height: 900, width: 1280 };
const SCREENSHOTS = join(import.meta.dirname, "screenshots");
/** How long a model's first frame may take after the page opens: the worker starts the engine and builds the world, which on a loaded runner, and in WebKit, can outlast the default wait. */
const FIRST_FRAME_MS = 30_000;
/** An agent layer index no model has. */
const MISSING_LAYER = 7;

/** The models with free motes the checks open, and the first agent layer of each. */
const MODELS = [
  { id: "flocking", layer: "Boids" },
  { id: "predator-prey", layer: "Sheep" },
  { id: "ant-foraging", layer: "Ants" },
  { id: "planet", layer: "Organisms" },
] as const;

/**
 * The number of agents the overlay says it drew.
 * @param page - The page.
 * @returns The count, from the canvas's test hook.
 */
async function drawnCount(page: Page): Promise<number> {
  return Number(await page.getByTestId("agent-canvas").getAttribute("data-agent-count"));
}

/**
 * The number of pixels of the agent canvas that are not transparent: the overlay draws nothing else.
 * @param page - The page.
 * @returns The count.
 */
async function paintedPixels(page: Page): Promise<number> {
  // The tests are type-checked without the DOM's types, so the page-side code is source text, as the other checks' page scripts are. Every fourth byte of the image is a pixel's alpha.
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
 * @returns The view, or `undefined` before the address holds a run.
 */
async function addressView(page: Page): Promise<ViewOptions | undefined> {
  const fragment = new URL(page.url()).hash;
  if (!fragment.startsWith("#/run/")) {
    return undefined;
  }

  return (await decodeState(fragment.slice("#/run/".length), deflateCodec, diskTemplates)).view;
}

for (const { id, layer } of MODELS) {
  test(`${id} draws its agents over the patches and keeps each layer's switch in the address`, async ({
    page,
  }) => {
    await page.goto(`/#/model/${id}`);
    const agents = page.getByRole("checkbox", { name: new RegExp(`^${layer}`, "u") });
    await expect(agents).toBeChecked({ timeout: FIRST_FRAME_MS });
    // These checks are of the flat picture's overlay: a model that opens in three dimensions (the planet's globe) is switched to its flat view.
    const flat = page.getByRole("radiogroup", { name: "View mode" }).getByText(/^(?:Map|Slice)$/u);
    if ((await flat.count()) > 0) {
      await flat.click();
    }
    await expect.poll(async () => drawnCount(page), { timeout: FIRST_FRAME_MS }).toBeGreaterThan(0);
    await expect.poll(async () => paintedPixels(page)).toBeGreaterThan(0);
    await expect(
      page.getByRole("img", { name: new RegExp(`${layer}: \\d+ of \\d+ shown`, "u") }),
    ).toBeVisible();

    await agents.uncheck();
    await expect
      .poll(async () => (await addressView(page))?.hiddenAgents, { timeout: ADDRESS_MS })
      .toEqual([0]);
    const patches = page.getByRole("group", { name: "Layers" }).getByRole("checkbox").first();
    await patches.uncheck();
    await expect
      .poll(async () => (await addressView(page))?.cells, { timeout: ADDRESS_MS })
      .toBe(false);

    await page.reload();
    await expect(agents).not.toBeChecked({ timeout: FIRST_FRAME_MS });
    await expect(patches).not.toBeChecked();
    await expect(page.getByRole("img", { name: /^Patches hidden at tick/u })).toBeVisible();

    await agents.check();
    await patches.check();
    await expect
      .poll(async () => addressView(page), { timeout: ADDRESS_MS })
      .toMatchObject({
        cells: true,
        hiddenAgents: [],
      });
    await expect.poll(async () => paintedPixels(page)).toBeGreaterThan(0);
  });
}

test("a model without free motes draws no agent overlay and says so", async ({ page }) => {
  await page.goto("/#/model/life");
  await expect(page.getByRole("img", { name: /^Alive at tick/u })).toBeVisible({
    timeout: FIRST_FRAME_MS,
  });
  await expect(page.getByTestId("agent-canvas")).toHaveCount(0);
  await expect(page.getByText("This model has no free agents")).toBeVisible();
});

test("the keyboard switches an agent layer off and on", async ({ page }) => {
  await page.goto("/#/model/flocking");
  await expect.poll(async () => drawnCount(page), { timeout: FIRST_FRAME_MS }).toBeGreaterThan(0);
  const boids = page.getByRole("checkbox", { name: /^Boids/u });
  await boids.focus();
  await page.keyboard.press("Space");
  await expect(boids).not.toBeChecked();
  await expect.poll(async () => drawnCount(page)).toBe(0);
  await page.keyboard.press("Space");
  await expect.poll(async () => drawnCount(page)).toBeGreaterThan(0);
});

test("a link hiding an agent layer the model does not have still opens with every layer drawn", async ({
  page,
}) => {
  const state = {
    engine: ENGINE_MAJOR_VERSION,
    model: { id: "flocking", kind: "id" as const },
    seed: 1,
    tick: 0,
    values: {},
    view: {
      axes: [0, 1] as const,
      cells: true,
      fixed: [],
      hiddenAgents: [MISSING_LAYER],
      layer: 0,
    },
  };
  await page.goto(`/#/run/${await encodeState(state, deflateCodec, diskTemplates)}`);
  await expect(page.getByRole("checkbox", { name: /^Boids/u })).toBeChecked({
    timeout: FIRST_FRAME_MS,
  });
  await expect.poll(async () => drawnCount(page)).toBeGreaterThan(0);
});

const LAYOUTS = [
  ["narrow-light", NARROW, "light"],
  ["narrow-dark", NARROW, "dark"],
  ["wide-light", WIDE, "light"],
  ["wide-dark", WIDE, "dark"],
] as const;

/** The models whose screenshots are kept for review: the four with agents and a lattice of three dimensions without. */
const SHOWN = ["flocking", "predator-prey", "ant-foraging", "planet", "life-cubic"] as const;

for (const [name, size, scheme] of LAYOUTS) {
  test(`models with and without agents fit the screen: ${name}`, async ({ page }) => {
    mkdirSync(SCREENSHOTS, { recursive: true });
    await page.setViewportSize(size);
    await page.emulateMedia({ colorScheme: scheme });
    // The models are visited one after another on the same page, so each step waits for the last.
    await SHOWN.reduce(async (previous, id) => {
      await previous;
      await page.goto(`/#/model/${id}`);
      // The world is drawn as a slice, or as a box or a globe where the space offers one and the browser can draw it.
      await expect(
        page.getByRole("img", { name: / at tick \d+$/u }).or(page.getByTestId("world-canvas")),
      ).toBeVisible({
        timeout: FIRST_FRAME_MS,
      });
      await expect(page.getByTestId("metrics")).toContainText(/Tick \d+\S/u);
      expect(
        await page.evaluate(
          "document.documentElement.scrollWidth <= document.documentElement.clientWidth",
        ),
      ).toBe(true);
      await page.screenshot({
        fullPage: true,
        path: join(SCREENSHOTS, `agents-${id}-${name}.png`),
      });
    }, Promise.resolve());
  });
}
