import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import type { Page } from "@playwright/test";
import { FAILING_TITLE, failingModel } from "../test/support/failing-models.ts";
import { codeLink } from "./support/code-links.ts";
import { READY_MS } from "./support/offline.ts";
import { pageReady } from "./support/page-ready.ts";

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

/** What the bar says of the run: nothing runs in the gallery, and a model that failed gives the longest of its words, beside which the bar has the least room for the others. */
const RUNS = [
  { hash: "#/", heading: "Models", word: "No simulation" },
  {
    hash: await codeLink("typescript", { source: failingModel("rule") }),
    heading: FAILING_TITLE,
    word: "Stopped by an error",
  },
] as const;
type Run = (typeof RUNS)[number];

/** What a look at the status bar finds. */
interface Look {
  /** One line for each run of words, icon and button that a box above it cuts, with how far it runs past that box's edge. */
  readonly cut: readonly string[];
  /** Whether the icon of the offline state is drawn whole. */
  readonly icon: boolean;
  /** The words drawn of the offline state, empty where its icon stands alone. */
  readonly offline: string;
}

/**
 * Run in the page: what the status bar draws, cuts and leaves out. A part cut at an edge is clipped; a part the bar hides whole is not drawn, by `display: none`, by lying wholly outside a box that clips it, or by being kept only for assistive technology in a box a pixel wide. Page script, as text: the checks are compiled without the DOM's types.
 */
const LOOK = `(() => {
  const status = document.querySelector('[data-testid="offline-status"]');
  const bar = status.parentElement;
  const cut = [];
  const read = (element, box, name) => {
    if (box.width <= 1 || box.height <= 1) return false;
    for (let holder = element; holder !== bar.parentElement; holder = holder.parentElement) {
      if (getComputedStyle(holder).overflowX === "visible") continue;
      const edge = holder.getBoundingClientRect();
      if (edge.width <= 1 || box.top >= edge.bottom || box.bottom <= edge.top) return false;
      const past = Math.max(box.right - edge.right, edge.left - box.left);
      if (past > ${String(ROUNDING_PX)}) {
        cut.push(name + " runs " + past.toFixed(1) + " px past its box");
        return false;
      }
    }
    return true;
  };
  let offline = "";
  const walker = document.createTreeWalker(bar, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const words = node.data.trim();
    if (words === "") continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    if (read(node.parentElement, range.getBoundingClientRect(), JSON.stringify(words)) && status.contains(node) && node.parentElement.closest("button") === null) offline += words;
  }
  for (const button of bar.querySelectorAll("button")) {
    read(button.parentElement, button.getBoundingClientRect(), "the button " + (button.getAttribute("aria-label") ?? button.textContent));
  }
  const svg = status.querySelector("svg");
  return { cut, icon: read(svg.parentElement, svg.getBoundingClientRect(), "the offline icon"), offline };
})()`;

/**
 * Opens a page held in a state, waiting until the status bar shows it and what it says of the run.
 * @param page - The page.
 * @param kind - The state.
 * @param window - The window.
 * @param run - What the page runs.
 */
async function openIn(
  page: Page,
  kind: Kind,
  window: (typeof WINDOWS)[number],
  run: Run,
): Promise<void> {
  if (HOLDS[kind] !== "") {
    await page.addInitScript(HOLDS[kind]);
  }
  await page.setViewportSize(window);
  await page.goto(`/${run.hash}`);
  await pageReady(page, run.heading, OPEN_MS);
  const bar = page.getByRole("contentinfo", { name: "Status bar" });
  await expect(bar.getByText(run.word, { exact: true })).toBeVisible({ timeout: OPEN_MS });
  await expect(page.getByTestId("offline-status")).toHaveAttribute("data-offline", kind, {
    timeout: READY_MS,
  });
}

for (const window of WINDOWS) {
  for (const kind of KINDS) {
    for (const run of RUNS) {
      test(`the status bar cuts nothing it shows, and keeps the offline icon, while it says "${run.word}" and the app is ${kind} for offline use at ${String(window.width)} wide`, async ({
        page,
      }) => {
        await openIn(page, kind, window, run);
        const look = await page.evaluate<Look>(LOOK);
        expect(look.cut).toEqual([]);
        expect(look.icon, "the offline icon is drawn whole").toBe(true);
      });
    }
  }
}

/** The windows whose bar has room for the offline state's words beside what it says of a run: the gallery's everywhere, a failed model's on a desktop. */
const ROOMY = [
  { run: RUNS[0], window: WINDOWS[0] },
  { run: RUNS[0], window: WINDOWS[1] },
  { run: RUNS[0], window: WINDOWS[2] },
  { run: RUNS[1], window: WINDOWS[1] },
  { run: RUNS[1], window: WINDOWS[2] },
] as const;

for (const { run, window } of ROOMY) {
  test(`the offline state is said in words where the status bar has room for them: beside "${run.word}" at ${String(window.width)} wide`, async ({
    page,
  }) => {
    await openIn(page, "installing", window, run);
    const look = await page.evaluate<Look>(LOOK);
    expect(look.offline).toMatch(/^Preparing/u);
  });
}
