import { readFileSync } from "node:fs";
import { join } from "node:path";
import { build } from "esbuild";
import { chromium, expect, firefox, webkit } from "@playwright/test";
import { diagnosedIn, observe, test } from "./support/stall-diagnostics.ts";
import type { BrowserType, Page } from "@playwright/test";
import { createModelWorld } from "@mearman/motes-wasm";
import { checkDocument, documentHash, encodeDocumentPayload } from "../src/document/index.ts";
import { decodeState, deflateCodec, fnv1a64 } from "../src/web/index.ts";
import { diskTemplates } from "../test/support/documents.ts";
import type { ViewerState } from "../src/web/index.ts";
import { storeLayout } from "./support/dock.ts";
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

  return hash.startsWith(PREFIX)
    ? decodeState(hash.slice(PREFIX.length), deflateCodec, diskTemplates)
    : undefined;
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
    const diagnostics = await observe(page);

    return await diagnosedIn(diagnostics, async () => {
      await page.goto(link);
      await expect(page.getByTestId("metrics")).toContainText(`Tick ${String(STEPS)}`);

      return await shownDigest(page);
    });
  } finally {
    await browser.close();
  }
}

for (const id of MODELS) {
  test(
    `a link to ${id} made in one engine opens to the identical world in every engine`,
    { tag: "@cross-engine" },
    async ({ baseURL, browserName, page }) => {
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
    },
  );
}

/** The view of a link to Heaven's River that every engine must keep: the mode, the segment and the cutaway the topopolis is drawn in, and the camera. */
interface HeavensRiverView {
  readonly mode: string | undefined;
  readonly segment: number | undefined;
  readonly cutaway: string | undefined;
  readonly camera: unknown;
}

/** The segment the topopolis view is moved to before the link is made, far from the focus. */
const TOPOPOLIS_SEGMENT = 123_456;
/** How long a WebGL frame may take to appear under a software renderer on a loaded runner. */
const FRAME_MS = 20_000;

/**
 * What a state's view holds of the orbital or topopolis scene.
 * @param state - The address's state.
 * @returns The view, without the part of the address that is not the scene.
 */
function sceneOf(state: ViewerState): HeavensRiverView {
  return {
    camera: state.view.world?.camera,
    cutaway: state.view.cutaway,
    mode: state.view.world?.mode,
    segment: state.view.segment,
  };
}

/**
 * Opens a link in a fresh browser of an engine and reads the digest of the world it shows and the view its address settles on once the engine has drawn the scene.
 * @param name - Playwright's name for the engine.
 * @param baseURL - The address the app is served at.
 * @param link - The link.
 * @returns The digest and the view.
 */
async function openSceneIn(
  name: string,
  baseURL: string,
  link: string,
): Promise<{ readonly digest: string; readonly view: HeavensRiverView }> {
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
      await expect(page.getByTestId("metrics")).toContainText(`Tick ${String(STEPS)}`);
      await expect(page.getByTestId("world-canvas")).toBeVisible({ timeout: FRAME_MS });
      const digest = await shownDigest(page);
      // The address is rewritten once the scene has been drawn, so the view read after it is the one the engine settled on.
      await expect
        .poll(async () => (await stateOf(page.url()))?.view.world?.mode, { timeout: ADDRESS_MS })
        .toBeDefined();
      const state = await stateOf(page.url());
      if (state === undefined) {
        throw new Error("the address holds no state");
      }

      return { digest, view: sceneOf(state) };
    });
  } finally {
    await browser.close();
  }
}

for (const mode of ["orbital", "topopolis"] as const) {
  test(
    `a link to heavens-river in its ${mode} view with the camera moved opens to the identical world and view in every engine`,
    { tag: "@cross-engine" },
    async ({ baseURL, browserName, page }) => {
      if (baseURL === undefined) {
        throw new Error("the configuration gives no base address");
      }
      // The view mode and the segment are in the side panel's Layers tab, where a returning visitor who left it there finds them.
      await storeLayout(page, { active: { left: "layers" } });
      await page.goto("/#/model/heavens-river");
      await shownDigest(page);
      await Array.from({ length: STEPS }).reduce<Promise<void>>(async (previous) => {
        await previous;
        await page.keyboard.press("ArrowRight");
      }, Promise.resolve());
      await expect(page.getByTestId("metrics")).toContainText(`Tick ${String(STEPS)}`);
      const canvas = page.getByTestId("world-canvas");
      await expect(canvas).toBeVisible({ timeout: FRAME_MS });
      if (mode === "topopolis") {
        await page
          .getByRole("radiogroup", { name: "View mode" })
          .getByText("Topopolis", { exact: true })
          .click();
        const segment = page.getByRole("textbox", { name: "Segment" });
        await segment.fill(String(TOPOPOLIS_SEGMENT));
        await segment.press("Enter");
      }
      const opening = (await stateOf(page.url()))?.view.world?.camera;
      // The camera is moved with the keyboard, which orbits it, and the address follows it.
      await canvas.focus();
      await canvas.press("ArrowRight");
      await canvas.press("ArrowUp");
      await expect
        .poll(
          async () => {
            const view = (await stateOf(page.url()))?.view;

            return (
              view?.world?.mode === mode &&
              JSON.stringify(view.world.camera) !== JSON.stringify(opening) &&
              (mode === "orbital" || view.segment === TOPOPOLIS_SEGMENT)
            );
          },
          { timeout: ADDRESS_MS },
        )
        .toBe(true);
      const link = page.url();
      const state = await stateOf(link);
      if (state === undefined) {
        throw new Error("the address holds no state");
      }
      const expected = referenceDigest(state);
      expect(await shownDigest(page)).toBe(expected);

      const others = requested.filter((engine) => engine !== browserName);
      const opened = await Promise.all(
        others.map(async (name) => openSceneIn(name, baseURL, link)),
      );
      expect(Object.fromEntries(others.map((name, index) => [name, opened[index]]))).toEqual(
        Object.fromEntries(
          others.map((name) => [name, { digest: expected, view: sceneOf(state) }]),
        ),
      );
    },
  );
}

/** The document the engines hash: the first fixture of the document format. */
const DOCUMENT_FIXTURE = join(
  import.meta.dirname,
  "..",
  "test",
  "fixtures",
  "document",
  "v1",
  "life.json",
);
/** The global the bundled document entry publishes on the page. */
const DOCUMENT_GLOBAL = "motesDocument";

/**
 * Bundles the document library and the platform compression for a page.
 * @returns The script, which publishes its exports as one global.
 */
async function documentBundle(): Promise<string> {
  const result = await build({
    bundle: true,
    entryPoints: [join(import.meta.dirname, "support", "document-entry.ts")],
    format: "iife",
    platform: "browser",
    target: "es2023",
    write: false,
  });
  const bundle = result.outputFiles[0]?.text;
  if (bundle === undefined) {
    throw new Error("the bundle produced no output");
  }

  return bundle;
}

test("a document has the same hash in this engine as in Node, and a payload made in Node opens here", async ({
  page,
}) => {
  const raw: unknown = JSON.parse(readFileSync(DOCUMENT_FIXTURE, "utf8"));
  const checked = checkDocument(raw);
  if (!checked.ok) {
    throw new Error(JSON.stringify(checked.diagnostics));
  }
  const expected = documentHash(checked.document);
  const nodePayload = await encodeDocumentPayload(checked.document, deflateCodec);
  await page.goto("about:blank");
  await page.addScriptTag({ content: await documentBundle() });
  // Each engine's compression may write different bytes for the same document, so the payloads are compared by what they open to, not byte for byte.
  const hashes = await page.evaluate(`(async () => {
    const library = globalThis.${DOCUMENT_GLOBAL};
    const checked = library.checkDocument(${JSON.stringify(raw)});
    const own = await library.encodeDocumentPayload(checked.document, library.deflateCodec);
    const opened = await library.decodeDocumentPayload(${JSON.stringify(nodePayload)}, library.deflateCodec);
    const reopened = await library.decodeDocumentPayload(own, library.deflateCodec);
    return {
      direct: library.documentHash(checked.document),
      fromNode: library.documentHash(opened.document),
      roundTrip: library.documentHash(reopened.document),
    };
  })()`);
  expect(hashes).toEqual({ direct: expected, fromNode: expected, roundTrip: expected });
});
