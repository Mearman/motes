import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import type { Page } from "@playwright/test";
import { READY_MS } from "./support/offline.ts";

/** The window widths the status bar is read at: a phone, the narrowest window with the workbench's panes, and a desktop. */
const WINDOWS = [
  { height: 812, width: 375 },
  { height: 812, width: 768 },
  { height: 900, width: 1440 },
] as const;
/** How far a word may run past the edge of the box that clips it, in pixels, for sub-pixel rounding. */
const ROUNDING_PX = 0.5;
/** Opening the page on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;

/** The states of getting ready to work offline the checks hold the page in. */
const KINDS = ["installing", "deferred", "ready"] as const;
type Kind = (typeof KINDS)[number];

/** How the page is held in each state, by a script that runs before the app. */
const HOLDS: Readonly<Record<Kind, string>> = {
  // The service worker's registration never settles, so the page waits for it for as long as the check reads it.
  installing: `Object.defineProperty(ServiceWorkerContainer.prototype, "register", { configurable: true, value: () => new Promise(() => {}) });`,
  // The browser asks the page to save data, so the app saves its shell but leaves the Python runtime until asked.
  deferred: `Object.defineProperty(Navigator.prototype, "connection", { configurable: true, get: () => ({ saveData: true }) });`,
  // Nothing is held: the app saves itself and reports that it is ready.
  ready: "",
};

/**
 * Run in the page: each run of words in the status bar that a box above it clips, with how far it runs past that box's edge. A word cut at the edge is clipped; a word the bar hides whole (`display: none`) or keeps only for assistive technology (a box a pixel wide) is not drawn and not read. Page script, as text: the checks are compiled without the DOM's types.
 */
const CLIPPED = `(() => {
  const bar = document.querySelector('[data-testid="offline-status"]').parentElement;
  const clipped = [];
  const walker = document.createTreeWalker(bar, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    if (node.data.trim() === "") continue;
    const own = node.parentElement.getBoundingClientRect();
    if (own.width <= 1 || own.height <= 1) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    const words = range.getBoundingClientRect();
    for (let holder = node.parentElement; holder !== bar.parentElement; holder = holder.parentElement) {
      const style = getComputedStyle(holder);
      if (style.overflowX === "visible") continue;
      const box = holder.getBoundingClientRect();
      const past = Math.max(words.right - box.right, box.left - words.left);
      if (past > ${String(ROUNDING_PX)}) {
        clipped.push(JSON.stringify(node.data.trim()) + " runs " + past.toFixed(1) + " px past its box");
        break;
      }
    }
  }
  return clipped;
})()`;

/**
 * Opens the gallery held in a state, waiting until the status bar shows it.
 * @param page - The page.
 * @param kind - The state.
 * @param window - The window.
 */
async function openIn(page: Page, kind: Kind, window: (typeof WINDOWS)[number]): Promise<void> {
  if (HOLDS[kind] !== "") {
    await page.addInitScript(HOLDS[kind]);
  }
  await page.setViewportSize(window);
  await page.goto("/#/");
  await expect(page.getByRole("heading", { level: 1, name: "Models" })).toBeVisible({
    timeout: OPEN_MS,
  });
  await expect(page.getByTestId("offline-status")).toHaveAttribute("data-offline", kind, {
    timeout: READY_MS,
  });
}

for (const window of WINDOWS) {
  for (const kind of KINDS) {
    test(`the status bar shows its words whole, never cut mid-word, while the app is ${kind} for offline use at ${String(window.width)} wide`, async ({
      page,
    }) => {
      await openIn(page, kind, window);
      expect(await page.evaluate<readonly string[]>(CLIPPED)).toEqual([]);
    });
  }
}
