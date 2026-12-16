import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import type { Locator, Page } from "@playwright/test";
import { showOnly, showView, viewControl, viewFrame } from "./support/views.ts";

/** Where an element is drawn in the window, in pixels. */
interface Box {
  readonly height: number;
  readonly width: number;
  readonly x: number;
  readonly y: number;
}

/** A flocking system paused at tick 603, as a shared link stores it: the state that showed the crash on choosing Python. */
const FLOCKING_RUN =
  "#/run/3.eyJtIjoiZmxvY2tpbmciLCJwIjp7ImFsaWdubWVudCI6MC4zLCJjb2hlc2lvbiI6MC4xLCJjb3VudCI6NjAsInNlcGFyYXRpb24iOjAuNCwic2VwYXJhdGlvbkRpc3RhbmNlIjoxLjUsInNpemUiOjI0LCJzcGVlZExpbWl0IjowLjQsInZpc2lvbiI6M30sInMiOjEsInQiOjYwMywidiI6eyJhIjpbMCwxXSwiZiI6WzEyLDEyXSwibCI6MH19";
/** Loading Python's parser and drawing several hundred blocks on a loaded machine. */
const DRAW_MS = 60_000;
/** The waits for a drawn view the switching test may need at most, one per view shown. */
const SWITCHES = 5;
const PAGE_SIZE = { height: 900, width: 1400 };

/** Run in the page before its own scripts: wraps `setAttribute` to report any attribute written as `NaN`, whatever value type the caller passes, which the browser converts to text. It is page script, so it is written as text, outside this file's types. */
const REPORT_NAN = `
const setAttribute = Element.prototype.setAttribute;
Element.prototype.setAttribute = function setChecked(name, value) {
  const text = String(value);
  if (text.includes("NaN")) {
    globalThis.motesReportNaN(\`<\${this.tagName}> \${name}="\${text}"\`);
  }
  setAttribute.call(this, name, text);
};
`;

/** What went wrong on the page: uncaught errors, console errors, and any SVG attribute written as `NaN`, which Firefox reports only as a warning. */
interface Faults {
  readonly errors: string[];
}

/**
 * Records every fault on a page from before its first script runs.
 * @param page - The page.
 * @returns The faults, filled in as they happen.
 */
async function watch(page: Page): Promise<Faults> {
  const faults: Faults = { errors: [] };
  page.on("pageerror", (error) => {
    faults.errors.push(`uncaught: ${error.message}`);
  });
  page.on("console", (message) => {
    if (message.type() === "error") {
      faults.errors.push(`console: ${message.text()}`);
    }
  });
  await page.exposeFunction("motesReportNaN", (write: string) => {
    faults.errors.push(`NaN attribute: ${write}`);
  });
  await page.addInitScript(REPORT_NAN);

  return faults;
}

/**
 * The box a locator's element takes in the window.
 * @param locator - The element.
 * @returns Its box.
 */
async function boxOf(locator: Readonly<Locator>): Promise<Box> {
  const box = await locator.boundingBox();
  if (box === null) {
    throw new Error(`${String(locator)} is not drawn`);
  }

  return box;
}

/**
 * Scrolls the page so an element's lower edge meets the foot of the window.
 * @param locator - The element.
 */
async function footOf(locator: Readonly<Locator>): Promise<void> {
  const box = await boxOf(locator);
  await locator
    .page()
    .evaluate(`window.scrollBy(0, ${String(box.y + box.height - PAGE_SIZE.height)})`);
}

/**
 * Whether an element shares any of the window with another drawn element.
 * @param locator - The element.
 * @param others - The elements that must not overlap it.
 * @returns True when one of them overlaps it.
 */
async function overlapping(
  locator: Readonly<Locator>,
  others: readonly Locator[],
): Promise<boolean> {
  const box = await boxOf(locator);
  const boxes = await Promise.all(others.map(async (other) => other.boundingBox()));

  return boxes.some(
    (other) =>
      other !== null &&
      other.x < box.x + box.width &&
      box.x < other.x + other.width &&
      other.y < box.y + box.height &&
      box.y < other.y + other.height,
  );
}

test("opens a shared flocking link and switches its document between blocks, TypeScript and Python, back and forth, with no error", async ({
  page,
}) => {
  test.setTimeout(SWITCHES * DRAW_MS);
  const faults = await watch(page);
  await page.setViewportSize(PAGE_SIZE);
  await page.goto(`./${FLOCKING_RUN}`);
  await (["Blocks", "Python", "TypeScript", "Python", "Blocks", "TypeScript"] as const).reduce(
    async (previous, view) => {
      await previous;
      await showOnly(page, view);
    },
    Promise.resolve(),
  );
  expect(faults.errors).toEqual([]);
});

test("keeps the offline status clear of the editor's controls wherever the page is scrolled, so each takes its own clicks", async ({
  page,
}) => {
  test.setTimeout(DRAW_MS * 2);
  await page.setViewportSize(PAGE_SIZE);
  await page.goto("./#/model/flocking");
  const notice = page.getByTestId("offline-status");
  await expect(notice).toBeVisible({ timeout: DRAW_MS });
  // Each control is shown in the view that holds it, then scrolled to the foot of the window, where a notice fixed or stuck there would cover it; a trial click cannot show this, since it scrolls a covered target elsewhere until it is clear.
  const controls: readonly (readonly ["Blocks" | "Python", Locator])[] = [
    ["Python", viewFrame(page, "Python").getByRole("button", { name: "Run in Python" })],
    ["Python", viewControl(page)],
    // The zoom controls sit at the workspace's lower right, where a notice at the window's lower right lands.
    ["Blocks", viewFrame(page, "Blocks").getByRole("button", { name: "Zoom in" })],
  ];
  const overlaps = await controls.reduce<Promise<string[]>>(async (previous, [view, control]) => {
    const found = await previous;
    await showView(page, view);
    await footOf(control);
    const covered = await overlapping(control, [notice]);

    return covered ? [...found, String(control)] : found;
  }, Promise.resolve([]));
  expect(overlaps).toEqual([]);
});

/** The least height in pixels of a block's text as the workspace first frames the program: as large as the app's small print. */
const BLOCK_TEXT_MIN_PX = 11;
/** The largest a toolbox category's label is set, in pixels: the app's small text, Mantine's `sm` at the default scale. */
const TOOLBOX_LABEL_MAX_PX = 14;

test("draws the blocks at a readable size, with the toolbox in the app's type and the zoom buttons in the view's tools", async ({
  page,
}) => {
  test.setTimeout(DRAW_MS * 2);
  await page.setViewportSize(PAGE_SIZE);
  await page.goto("./#/model/flocking");
  await showOnly(page, "Blocks");
  const source = viewFrame(page, "Blocks");
  const text = source.locator(".blocklyBlockCanvas .blocklyText").first();
  await expect
    .poll(async () => (await text.boundingBox())?.height ?? 0)
    .toBeGreaterThanOrEqual(BLOCK_TEXT_MIN_PX);
  const labelSize = Number.parseFloat(
    String(
      await page.evaluate(
        "getComputedStyle(document.querySelector('.blocklyToolboxCategoryLabel, .blocklyTreeLabel')).fontSize",
      ),
    ),
  );
  expect(labelSize).toBeLessThanOrEqual(TOOLBOX_LABEL_MAX_PX);
  await expect(source.locator(".blocklyZoom")).toHaveCount(0);
  const tools = source.getByRole("toolbar", { name: "Block tools" });
  await expect(tools.getByRole("button", { name: "Zoom in" })).toBeVisible();
  await expect(tools.getByRole("button", { name: "Zoom out" })).toBeVisible();
});
