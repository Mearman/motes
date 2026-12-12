import { expect, test } from "@playwright/test";

/** The model whose editor is opened: its source is checked against the whole TypeScript library. */
const MODEL_ROUTE = "#/model/life";
/** Loading the editor's chunks, the parser and drawing the blocks on a loaded machine. */
const EDITOR_OPEN_MS = 60_000;
/** The palette is checked once the source has been still for half a second, then the check itself runs; this is long enough for both on a loaded machine. */
const PALETTE_SETTLE_MS = 5_000;
/** The longest the page may go without drawing a frame while the editor mounts and its palette is built. Building the palette on the page's thread (the TypeScript program over the library declarations) holds it far longer than this; the bound leaves room for drawing the blocks. */
const MAX_FRAME_GAP_MS = 750;
/** The file names of the library declaration chunks the build writes, which only the palette's worker loads. */
const LIBRARY_CHUNK = /\/lib\.[\w.]+\.d-[\w-]+\.js$/u;

/** Run in the page before its own scripts: records the longest gap between two animation frames, which is how long the page's thread was held, in every engine (the Long Tasks API is Chromium's alone). It is page script, so it is written as text, outside this file's types. */
const FRAME_GAP_PROBE = `
globalThis.motesFrameGap = { max: 0 };
let last = performance.now();
const tick = (now) => {
  globalThis.motesFrameGap.max = Math.max(globalThis.motesFrameGap.max, now - last);
  last = now;
  requestAnimationFrame(tick);
};
requestAnimationFrame(tick);
`;

test("the TypeScript palette is built in a worker and never holds the page's thread", async ({
  page,
}) => {
  const workers: string[] = [];
  page.on("worker", (worker) => {
    workers.push(worker.url());
  });
  await page.addInitScript(FRAME_GAP_PROBE);
  await page.goto(`/${MODEL_ROUTE}`);
  await expect(page.getByRole("region", { name: "Model editor" })).toBeVisible({
    timeout: EDITOR_OPEN_MS,
  });
  // The page's own start-up, which parses and runs the application, is not the palette's: measure from here.
  await page.evaluate("globalThis.motesFrameGap.max = 0");
  await expect
    .poll(() => workers.some((url) => url.includes("palette.worker")), {
      timeout: EDITOR_OPEN_MS,
    })
    .toBe(true);
  await page.waitForTimeout(PALETTE_SETTLE_MS);

  // A script the page loads shows in its resource timing, a script a worker loads does not: the library declarations are the worker's alone.
  const loadedByPage = await page.evaluate<string[]>(
    "performance.getEntriesByType('resource').map((entry) => entry.name)",
  );
  expect(loadedByPage.filter((url) => LIBRARY_CHUNK.test(new URL(url).pathname))).toEqual([]);
  const longestGap = await page.evaluate<number>("globalThis.motesFrameGap.max");
  expect(longestGap).toBeLessThan(MAX_FRAME_GAP_MS);
});
