import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";
import { FIRST_FRAME } from "../app/src/editor/framing.ts";
import { framing, framingProblems } from "./support/blocks-framing.ts";
import { storeLayout } from "./support/dock.ts";
import { test } from "./support/stall-diagnostics.ts";

/** The largest model's document, whose hats run down many screens. */
const LARGEST = "#/model/heavens-river";
const WINDOWS = [
  { height: 900, name: "a desktop", width: 1440 },
  { height: 1080, name: "a wide desktop", width: 1920 },
] as const;
/** Opening the largest model and drawing all its blocks on a loaded machine; this only guards against a hang. */
const OPEN_MS = 120_000;

/** What the workspace holds at a moment. */
interface Drawn {
  /** The blocks drawn. */
  readonly blocks: number;
  /** The hats, and any other block loose on the workspace. */
  readonly hats: number;
  /** Where the canvas is and its scale: its left, its top and the scale, in pixels. */
  readonly canvas: readonly number[];
  /** Where each hat starts below the highest of them, in screens at the least scale the first screen is framed at. */
  readonly tops: readonly number[];
}

/** Run before the page's own scripts: reads what the workspace holds in the task that shows it, so nothing drawn later is counted. Page script, as text: the checks are compiled without the DOM's types. */
const READ_WHEN_SHOWN = `
globalThis.readBlocks = () => {
  const host = document.querySelector('div[role="region"][aria-label="Block workspace"]');
  const canvas = host.querySelector(".blocklySvg > .blocklyWorkspace > .blocklyBlockCanvas");
  const scale = Number(/scale\\(([0-9.]+)\\)/u.exec(canvas.getAttribute("transform"))[1]);
  const boxes = [...canvas.querySelectorAll(":scope > .blocklyBlock > .blocklyPath")].map((path) => path.getBoundingClientRect().top / scale);
  const screen = host.querySelector(".blocklySvg").getBoundingClientRect().height / ${String(FIRST_FRAME.minScale)};
  return {
    blocks: canvas.querySelectorAll(".blocklyBlock").length,
    hats: boxes.length,
    tops: boxes.map((top) => (top - Math.min(...boxes)) / screen),
    canvas: canvas.getAttribute("transform").match(/-?[0-9.]+(?:e-?[0-9]+)?/gu).map(Number),
  };
};
new MutationObserver((_, observer) => {
  const host = document.querySelector('div[role="region"][aria-label="Block workspace"]');
  if (host !== null && host.dataset.drawing !== undefined && host.dataset.drawing !== "true") {
    observer.disconnect();
    globalThis.blocksWhenShown = { ...globalThis.readBlocks(), drawing: host.dataset.drawing };
  }
}).observe(document, { attributeFilter: ["data-drawing"], attributes: true, childList: true, subtree: true });
`;

async function read(page: Page, expression: string): Promise<Drawn> {
  return page.evaluate<Drawn>(expression);
}

/** How many decimal places two places agree to: Blockly works the canvas's place out again as the scrollbars grow, which moves it by a rounding error no pixel shows. */
const PLACES_AGREE_TO = 3;

function expectSamePlaces(actual: readonly number[], expected: readonly number[]): void {
  expect(actual).toHaveLength(expected.length);
  for (const [index, place] of expected.entries()) {
    expect(actual[index]).toBeCloseTo(place, PLACES_AGREE_TO);
  }
}

for (const window of WINDOWS) {
  test(`on ${window.name} the largest model's blocks are shown once those of the first screen are drawn, and the rest follow without moving them`, async ({
    page,
  }) => {
    await page.setViewportSize({ height: window.height, width: window.width });
    await page.addInitScript(READ_WHEN_SHOWN);
    await page.goto(`/${LARGEST}`);
    await expect(page.locator('div[role="region"][aria-label="Block workspace"]')).toHaveAttribute(
      "data-drawing",
      "false",
      { timeout: OPEN_MS },
    );
    const shown = await read(page, "globalThis.blocksWhenShown");
    const whole = await read(page, "globalThis.readBlocks()");
    // Every hat drawn before the blocks were shown starts on the first screen: one below it is work the reader waited for and could not see.
    expect(shown.tops.filter((top) => top >= 1)).toEqual([]);
    expect(shown.hats).toBeGreaterThan(0);
    expect(shown.hats).toBeLessThan(whole.hats);
    expect(shown.blocks).toBeLessThan(whole.blocks);
    // And every hat of the first screen was drawn by then, so the reader sees no gap filled in.
    expect(shown.hats).toBe(whole.tops.filter((top) => top < 1).length);
    expectSamePlaces(whole.tops.slice(0, shown.hats), shown.tops);
    expect(shown.canvas).not.toEqual([]);
    expectSamePlaces(whole.canvas, shown.canvas);
  });
}

/** Has the browser tell the block view of its size only once its blocks are drawn, as on a page slow to lay out, and marks the view when it has. */
const TELL_THE_SIZE_LATE = `
  const Observer = globalThis.ResizeObserver;
  globalThis.ResizeObserver = class extends Observer {
    constructor(told) {
      super((entries, observer) => {
        const blocks = entries.map(({ target }) => target).find((target) => target.querySelector(":scope > .injectionDiv") !== null);
        if (blocks === undefined) {
          told(entries, observer);
          return;
        }
        const wait = setInterval(() => {
          if (blocks.dataset.ready !== "true") return;
          clearInterval(wait);
          told(entries, observer);
          blocks.dataset.toldItsSize = "true";
        });
      });
    }
  };
`;

test("blocks drawn before the browser tells their view its size are framed in the room the toolbox leaves them", async ({
  page,
}) => {
  await page.addInitScript(TELL_THE_SIZE_LATE);
  // Beside the stage of this window the blocks have no room for the toolbox, which is put away.
  await page.setViewportSize({ height: 768, width: 1024 });
  await storeLayout(page, {
    active: {},
    bottomOpen: false,
    placement: { source: "right" },
    rightOpen: true,
    side: "model",
    sizes: {},
  });
  await page.goto("/#/model/seed-dispersal");
  await expect(page.locator('[data-told-its-size="true"]')).toBeAttached({ timeout: OPEN_MS });
  const framed = await framing(page);
  // The model's first blocks fit above the least scale without the toolbox, and are held to the least scale beside it.
  expect(framed.expected).toBeGreaterThan(FIRST_FRAME.minScale);
  expect(framingProblems(framed)).toEqual([]);
});
