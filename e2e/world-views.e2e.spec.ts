import { chromium, expect, firefox, webkit } from "@playwright/test";
import { diagnosedIn, observe, test } from "./support/stall-diagnostics.ts";
import type { BrowserType, Locator, Page } from "@playwright/test";
import { BYTES_PER_INSTANCE, decodeState, defaultCamera, deflateCodec } from "../src/web/index.ts";
import type { ViewerState, WorldView } from "../src/web/index.ts";
import { isEngineName, launchOptionsFor } from "./engine-launch.ts";
import { storeLayout } from "./support/dock.ts";

// The view mode, axes, cut and fourth-axis player and the layer switches are in the side panel's Layers tab; these checks open it there, as a returning visitor who left it there would.
test.beforeEach(async ({ page }) => {
  await storeLayout(page, { active: { left: "layers" } });
});

/** Where the share link starts. */
const PREFIX = "#/run/";
/** How long the address may take to follow the view: it is rewritten after a short pause in changes. */
const ADDRESS_MS = 10_000;
/** How long a WebGL frame may take to appear under a software renderer on a loaded runner. */
const FRAME_MS = 20_000;
/** The draw calls a box frame may take at most: opaque and translucent cells, the box edges and headings, the agent marks and the gizmo. */
const BOX_DRAW_CALLS = 5;
/** The bytes of the box's twelve edges and of each heading line: two vertices of three floats and four colour bytes. */
const XYZ = 3;
const RGBA = 4;
const LINE_BYTES = 2 * (XYZ * Float32Array.BYTES_PER_ELEMENT + RGBA);
const BOX_EDGES = 12;
/** The gizmo's three axis lines, uploaded once per renderer. */
const GIZMO_LINES = 3;
/** The floor grid's lines: at most sixteen squares a side, so fifteen lines across and fifteen in depth. */
const GRID_LINES = 30;
/** The browser engines the cross-engine check opens a link in, by Playwright's name. */
const ENGINES: Readonly<Record<string, BrowserType>> = { chromium, firefox, webkit };
const requested = (process.env.MOTES_BROWSERS ?? Object.keys(ENGINES).join(",")).split(",");
/** The camera a box opens with. */
const OPENING = defaultCamera("volume4d");
/** The hypercube's default side, whose middle is where its fourth axis is held at first. */
const HYPER_SIDE = 7;
const W_AXIS = 3;
const HEAVENS_RIVER_TEST_SEGMENT = 123_456;

/**
 * Whether the page's browser can draw WebGL2, which decides whether the 3D path or its fallback is checked.
 * @param page - The page.
 * @returns Whether a canvas gives a WebGL2 context.
 */
async function hasWebGL2(page: Page): Promise<boolean> {
  // The page script is text, since the checks are compiled without the DOM's types.
  const supported: unknown = await page.evaluate(
    'document.createElement("canvas").getContext("webgl2") !== null',
  );

  return supported === true;
}

/**
 * Fails unless the engine draws WebGL2: every engine is launched to (`e2e/engine-launch.ts`), so a 3D check that finds none is a broken launch, never a reason to skip. The fallback without WebGL2 has a check of its own that removes it on purpose.
 * @param page - The page.
 */
async function expectWebGL2(page: Page): Promise<void> {
  expect(await hasWebGL2(page), `${test.info().project.name} draws no WebGL2`).toBe(true);
}

/**
 * The state the address holds, once it holds a run.
 * @param page - The viewer.
 * @returns The state.
 */
async function addressState(page: Page): Promise<ViewerState> {
  await expect
    .poll(() => new URL(page.url()).hash.startsWith(PREFIX), { timeout: ADDRESS_MS })
    .toBe(true);

  return decodeState(new URL(page.url()).hash.slice(PREFIX.length), deflateCodec);
}

/**
 * A numeric data attribute of the 3D canvas, once a frame is drawn.
 * @param canvas - The canvas.
 * @param name - The attribute, without `data-`.
 * @returns Its value.
 */
async function work(canvas: Readonly<Locator>, name: string): Promise<number> {
  await expect(canvas).toHaveAttribute(`data-${name}`, /^\d+$/u, { timeout: FRAME_MS });

  return Number(await canvas.getAttribute(`data-${name}`));
}

test.describe("the three-dimensional views", () => {
  test("draws a cube as a box whose work is bounded by its cells, or explains the slice it falls back to", async ({
    page,
  }) => {
    await page.goto("/#/model/life-cubic");
    await expectWebGL2(page);
    const canvas = page.getByTestId("world-canvas");
    await expect(canvas).toBeVisible({ timeout: FRAME_MS });
    const cells = await work(canvas, "cells");
    const alive = Number(
      /alive (\d+)/u.exec((await page.getByTestId("metrics").textContent()) ?? "")?.[1],
    );
    expect(cells).toBe(alive);
    expect(await work(canvas, "draw-calls")).toBeLessThanOrEqual(BOX_DRAW_CALLS);
    expect(await work(canvas, "bytes-uploaded")).toBeLessThanOrEqual(
      cells * BYTES_PER_INSTANCE + (BOX_EDGES + GIZMO_LINES + GRID_LINES) * LINE_BYTES,
    );
    await expect(page.getByTestId("world-summary")).toContainText(`${String(cells)} drawn`);
    // Turning the camera redraws without uploading anything.
    const before = await work(canvas, "frames");
    await canvas.focus();
    await canvas.press("ArrowUp");
    // The work attributes follow the frame drawn after the turn, which lands after the summary changes.
    await expect.poll(async () => work(canvas, "frames")).toBeGreaterThan(before);
    await expect(page.getByTestId("world-summary")).not.toContainText("26 degrees above");
    expect(await work(canvas, "bytes-uploaded")).toBe(0);
    await expect
      .poll(async () => (await addressState(page)).view.world?.camera.pitch, {
        timeout: ADDRESS_MS,
      })
      .toBeGreaterThan(OPENING.pitch);
    expect((await addressState(page)).view.world?.mode).toBe("volume3d");
  });

  test("moves through a hypercube's fourth axis and keeps the position and camera in the link", async ({
    page,
  }) => {
    await page.goto("/#/model/life-hypercubic");
    await expectWebGL2(page);
    const canvas = page.getByTestId("world-canvas");
    await expect(canvas).toBeVisible({ timeout: FRAME_MS });
    const slider = page.getByRole("slider", { name: /Position along w/u });
    await slider.focus();
    await slider.press("ArrowRight");
    // The slider takes the arrow key; the viewer must not also step the system with it.
    await expect(page.getByTestId("metrics")).toContainText("Tick 0");
    await canvas.focus();
    await canvas.press("+");
    await expect
      .poll(async () => (await addressState(page)).view.world?.camera.distance, {
        timeout: ADDRESS_MS,
      })
      .toBeLessThan(OPENING.distance);
    const state = await addressState(page);
    expect(state.view.world?.mode).toBe("volume4d");
    expect(state.view.fixed[W_AXIS]).toBe(Math.floor(HYPER_SIDE / 2) + 1);
  });

  test("draws the planet as a globe and inspects the cell under a click", async ({ page }) => {
    await page.goto("/#/model/planet");
    await expectWebGL2(page);
    const canvas = page.getByTestId("world-canvas");
    await expect(canvas).toBeVisible({ timeout: FRAME_MS });
    expect(await work(canvas, "draw-calls")).toBeGreaterThanOrEqual(1);
    // With the organisms hidden, the click lands on the cell under it rather than an organism.
    await page.getByRole("checkbox", { name: /^Organisms/u }).uncheck();
    await expect.poll(async () => work(canvas, "agents")).toBe(0);
    await canvas.click();
    await expect(page.getByTestId("inspector-readout")).toContainText(/^Cell \d+ at \(/u);
  });

  test("falls back to the slice with a notice when WebGL2 is missing, keeping the link's 3D view", async ({
    page,
  }) => {
    // The page script is text, since the checks are compiled without the DOM's types.
    await page.addInitScript(`{
      const original = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (kind, ...rest) {
        return kind === "webgl2" ? null : original.call(this, kind, ...rest);
      };
    }`);
    await page.goto("/#/model/life-cubic");
    await expect(page.getByTestId("world-fallback")).toBeVisible();
    await expect(page.getByTestId("world-fallback")).toContainText("WebGL2 is unavailable");
    await expect(page.getByRole("img", { name: /^Alive at tick/u })).toBeVisible();
    await expect(page.getByTestId("world-canvas")).toHaveCount(0);
    expect((await addressState(page)).view.world?.mode).toBe("volume3d");
  });

  test("inspects a cell of a flat model's slice", async ({ page }) => {
    await page.goto("/#/model/life");
    const picture = page.getByRole("img", { name: /^Alive at tick/u });
    await expect(picture).toBeVisible();
    await picture.click();
    await expect(page.getByTestId("inspector-readout")).toContainText(
      /^Cell \d+ at \(\d+, \d+\): Alive [01]/u,
    );
  });

  test("switches a cube to its slice and leaves the three-dimensional view out of the link", async ({
    page,
  }) => {
    await page.goto("/#/model/life-cubic");
    await expectWebGL2(page);
    await page
      .getByRole("radiogroup", { name: "View mode" })
      .getByText("Slice", { exact: true })
      .click();
    await expect(page.getByRole("img", { name: /^Alive at tick/u })).toBeVisible();
    await expect
      .poll(async () => (await addressState(page)).view.world, { timeout: ADDRESS_MS })
      .toBeUndefined();
  });

  test("draws Heaven's River in orbital and topopolis modes, navigates segments cleanly, preserves observation invariance, and round-trips links", async ({
    page,
  }) => {
    await page.goto("/#/model/heavens-river");
    await expectWebGL2(page);
    const canvas = page.getByTestId("world-canvas");
    await expect(canvas).toBeVisible({ timeout: FRAME_MS });
    expect(await work(canvas, "draw-calls")).toBeGreaterThanOrEqual(1);
    expect(await work(canvas, "cells")).toBeGreaterThanOrEqual(1);
    const initialDigest = await page.getByLabel("Snapshot digest").textContent();

    await page
      .getByRole("radiogroup", { name: "View mode" })
      .getByText("Topopolis", { exact: true })
      .click();
    const segmentInput = page.getByRole("textbox", { name: "Segment" });
    await expect(segmentInput).toBeVisible();
    await segmentInput.fill(String(HEAVENS_RIVER_TEST_SEGMENT));
    await segmentInput.press("Enter");
    await page
      .getByRole("radiogroup", { name: "Cutaway mode" })
      .getByText("Interior", { exact: true })
      .click();

    await expect
      .poll(
        async () => {
          const state = await addressState(page);

          return (
            state.view.world?.mode === "topopolis" &&
            state.view.segment === HEAVENS_RIVER_TEST_SEGMENT &&
            state.view.cutaway === "interior"
          );
        },
        { timeout: ADDRESS_MS },
      )
      .toBe(true);
    expect(await page.getByLabel("Snapshot digest").textContent()).toBe(initialDigest);

    const shareHash = new URL(page.url()).hash;
    await page.goto(`/${shareHash}`);
    await expect(page.getByTestId("world-canvas")).toBeVisible({ timeout: FRAME_MS });
    const reloaded = await addressState(page);
    expect(reloaded.view.world?.mode).toBe("topopolis");
    expect(reloaded.view.segment).toBe(HEAVENS_RIVER_TEST_SEGMENT);
    expect(reloaded.view.cutaway).toBe("interior");
  });

  test("falls back to the unwrapped 4-river slice on Heaven's River when WebGL2 is missing", async ({
    page,
  }) => {
    await page.addInitScript(`{
      const original = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (kind, ...rest) {
        return kind === "webgl2" ? null : original.call(this, kind, ...rest);
      };
    }`);
    await page.goto("/#/model/heavens-river");
    await expect(page.getByTestId("world-fallback")).toBeVisible();
    await expect(page.getByTestId("world-fallback")).toContainText("WebGL2 is unavailable");
    await expect(page.getByRole("img", { name: /^Rivers & Straits at tick/u })).toBeVisible();
    await expect(page.getByTestId("world-canvas")).toHaveCount(0);
    expect((await addressState(page)).view.world?.mode).toBe("orbital");
  });
});

/**
 * Opens a link in a fresh browser of an engine and reads the view it settles on.
 * @param name - Playwright's name for the engine.
 * @param baseURL - The address the app is served at.
 * @param link - The link.
 * @returns The three-dimensional view the address holds once the engine drew it and rewrote the address.
 */
async function openIn(name: string, baseURL: string, link: string): Promise<WorldView | undefined> {
  const engine = ENGINES[name];
  if (engine === undefined || !isEngineName(name)) {
    throw new Error(`MOTES_BROWSERS names an unknown engine ${name}`);
  }
  const browser = await engine.launch(launchOptionsFor(name));
  try {
    const page = await browser.newPage({ baseURL });
    const diagnostics = await observe(page);

    return await diagnosedIn(diagnostics, async () => {
      await page.goto(link);
      await expect(page.getByTestId("metrics")).toContainText("Tick 0");
      await expectWebGL2(page);
      await expect(page.getByTestId("world-canvas")).toBeVisible({ timeout: FRAME_MS });

      return (await addressState(page)).view.world;
    });
  } finally {
    await browser.close();
  }
}

test(
  "opens a 3D link made in one engine with the same view in every engine",
  { tag: "@cross-engine" },
  async ({ baseURL, browserName, page }) => {
    if (baseURL === undefined) {
      throw new Error("the configuration names no address the app is served at");
    }
    await page.goto("/#/model/life-hypercubic");
    await expectWebGL2(page);
    const canvas = page.getByTestId("world-canvas");
    await expect(canvas).toBeVisible({ timeout: FRAME_MS });
    await canvas.focus();
    await canvas.press("ArrowRight");
    await canvas.press("ArrowUp");
    await expect
      .poll(async () => (await addressState(page)).view.world?.camera.pitch, {
        timeout: ADDRESS_MS,
      })
      .toBeGreaterThan(OPENING.pitch);
    const made = await addressState(page);
    const link = new URL(page.url()).hash;
    // The link is made in this project's engine and opened in each of the others, as the address checks do.
    const names = Object.keys(ENGINES).filter(
      (engine) => requested.includes(engine) && engine !== browserName,
    );
    const opened = await Promise.all(names.map(async (name) => openIn(name, baseURL, `/${link}`)));
    for (const [index, world] of opened.entries()) {
      // Every engine draws the link in 3D and keeps its view.
      expect(world, names[index]).toEqual(made.view.world);
    }
  },
);
