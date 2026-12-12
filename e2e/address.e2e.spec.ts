import { chromium, expect, firefox, test, webkit } from "@playwright/test";
import type { BrowserType, Page } from "@playwright/test";
import { createModelWorld } from "@mearman/motes-wasm";
import { decodeState, deflateCodec, fnv1a64 } from "../src/web/index.ts";
import type { ViewerState } from "../src/web/index.ts";
import { isEngineName, launchOptionsFor } from "./engine-launch.ts";

/** Models covering every kind of space the viewer slices: a plane, a cube and a hypercube cut through their centres, the planet's geodesic sphere, a network drawn as a strip, and a free kind drawn by the cells its motes are in. */
const MODELS = ["life", "life-cubic", "life-hypercubic", "planet", "virus", "flocking"];
/** The ticks stepped before the address is shared. */
const STEPS = 3;
const DIGEST = /^[0-9a-f]{16}$/u;
const PREFIX = "#/run/";
/** How long the address may take to follow the system: it is rewritten after a short pause in changes. */
const ADDRESS_MS = 10_000;
/** The browser engines the checks may run in, by Playwright's name for each; a run opens the link in every engine `MOTES_BROWSERS` names. */
const ENGINES: Readonly<Record<string, BrowserType>> = { chromium, firefox, webkit };
const requested = (process.env.MOTES_BROWSERS ?? Object.keys(ENGINES).join(",")).split(",");

/**
 * The state an address holds, read with the library's own decoder.
 * @param url - The page's address.
 * @returns The state, or `undefined` before the address holds a run.
 */
async function stateOf(url: string): Promise<ViewerState | undefined> {
  const { hash } = new URL(url);

  return hash.startsWith(PREFIX) ? decodeState(hash.slice(PREFIX.length), deflateCodec) : undefined;
}

/**
 * The snapshot digest a page shows once its world is built.
 * @param page - The viewer.
 * @returns The digest.
 */
async function shownDigest(page: Page): Promise<string> {
  const output = page.getByRole("status", { name: "Snapshot digest" });
  await expect(output).toHaveText(DIGEST);

  return (await output.textContent()) ?? "";
}

/**
 * The digest of the world an address describes, computed in Node by the WebAssembly engine: the reference every browser must reproduce.
 * @param state - The address's state.
 * @returns The digest of the world's snapshot at the state's tick.
 */
function referenceDigest(state: ViewerState): string {
  if (state.model.kind !== "id") {
    throw new Error("the address names no registered model");
  }
  using world = createModelWorld(state.model.id, state.values, state.seed);
  world.run(state.tick);

  return fnv1a64(world.serialise());
}

/**
 * Opens a link in a fresh browser of an engine and reads the digest of the world it shows.
 * @param name - Playwright's name for the engine.
 * @param baseURL - The address the app is served at.
 * @param link - The link.
 * @returns The digest.
 */
async function openIn(name: string, baseURL: string, link: string): Promise<string> {
  const engine = ENGINES[name];
  if (engine === undefined || !isEngineName(name)) {
    throw new Error(`MOTES_BROWSERS names an unknown engine ${name}`);
  }
  // Each engine's own launch options, since the project's would otherwise reach every engine launched from it.
  const browser = await engine.launch(launchOptionsFor(name));
  try {
    const page = await browser.newPage({ baseURL });
    await page.goto(link);
    await expect(page.getByTestId("metrics")).toContainText(`Tick ${String(STEPS)}`);

    return await shownDigest(page);
  } finally {
    await browser.close();
  }
}

for (const id of MODELS) {
  test(`a link to ${id} made in one engine opens to the identical world in every engine`, async ({
    baseURL,
    browserName,
    page,
  }) => {
    if (baseURL === undefined) {
      throw new Error("the configuration gives no base address");
    }
    await page.goto(`/#/model/${id}`);
    await shownDigest(page);
    // Each step is pressed after the one before it.
    await Array.from({ length: STEPS }).reduce<Promise<void>>(async (previous) => {
      await previous;
      await page.keyboard.press("ArrowRight");
    }, Promise.resolve());
    await expect(page.getByTestId("metrics")).toContainText(`Tick ${String(STEPS)}`);
    await expect
      .poll(async () => (await stateOf(page.url()))?.tick, { timeout: ADDRESS_MS })
      .toBe(STEPS);
    const link = page.url();
    const state = await stateOf(link);
    if (state === undefined) {
      throw new Error("the address holds no state");
    }
    const expected = referenceDigest(state);
    expect(await shownDigest(page)).toBe(expected);

    const others = requested.filter((engine) => engine !== browserName);
    const digests = await Promise.all(others.map(async (name) => openIn(name, baseURL, link)));
    expect(Object.fromEntries(others.map((name, index) => [name, digests[index]]))).toEqual(
      Object.fromEntries(others.map((name) => [name, expected])),
    );
  });
}
