import { join } from "node:path";
import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

/** Where an element is drawn in the window, in pixels. */
interface Box {
  readonly height: number;
  readonly width: number;
  readonly x: number;
  readonly y: number;
}

/** A flocking system paused at tick 603, as a shared link stores it: the state that showed the minimap's `NaN` frame and the crash on choosing Python. */
const FLOCKING_RUN =
  "#/run/1.eyJtIjoiZmxvY2tpbmciLCJwIjp7ImFsaWdubWVudCI6MC4zLCJjb2hlc2lvbiI6MC4xLCJjb3VudCI6NjAsInNlcGFyYXRpb24iOjAuNCwic2VwYXJhdGlvbkRpc3RhbmNlIjoxLjUsInNpemUiOjI0LCJzcGVlZExpbWl0IjowLjQsInZpc2lvbiI6M30sInMiOjEsInQiOjYwMywidiI6eyJhIjpbMCwxXSwiZiI6WzEyLDEyXSwibCI6MH19";
/** Loading Python's parser and drawing several hundred blocks on a loaded machine. */
const DRAW_MS = 60_000;
/** Long enough for the palette to be checked after a language change, which happens once the source has been still for half a second. */
const PALETTE_SETTLE_MS = 2000;
/** The waits for a drawn editor the switching test may need at most, one per language shown before its own quick ones. */
const SWITCHES = 4;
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
 * Waits for the source panel's editor to show the chosen language parsed and drawn as blocks.
 * @param source - The source panel.
 * @param language - The language the editor's select should show.
 */
async function drawn(source: Readonly<Locator>, language: string): Promise<void> {
  const editor = source.getByRole("region", { name: "Model editor" });
  await expect(editor).toHaveAttribute("data-language", language, { timeout: DRAW_MS });
  await expect(editor.getByTestId("editor-status")).not.toHaveText(/^Loading/u, {
    timeout: DRAW_MS,
  });
  await expect(source.locator(".blocklyDraggable").first()).toBeVisible({ timeout: DRAW_MS });
  await source.page().waitForTimeout(PALETTE_SETTLE_MS);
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

/** The least size in pixels of a block drawn in the minimap for it to be seen as a block rather than a line. */
const LEGIBLE_PX = 8;
/** Where the minimap is photographed for review. */
const SHOTS = join(import.meta.dirname, "..", "test-results", "minimap");

test("opens a shared flocking link and switches its source between TypeScript and Python, back and forth, with no error", async ({
  page,
}) => {
  test.setTimeout(SWITCHES * DRAW_MS);
  const faults = await watch(page);
  await page.setViewportSize(PAGE_SIZE);
  await page.goto(`./${FLOCKING_RUN}`);
  const source = page.getByRole("region", { name: "Model source" });
  await drawn(source, "ts");
  const languages = source.getByRole("radiogroup", { name: "Source language" });
  await languages.getByText("Python", { exact: true }).click();
  await drawn(source, "py");
  await languages.getByText("TypeScript", { exact: true }).click();
  await drawn(source, "ts");
  await languages.getByText("Python", { exact: true }).click();
  await drawn(source, "py");
  await languages.getByText("TypeScript", { exact: true }).click();
  await drawn(source, "ts");
  expect(faults.errors).toEqual([]);
});

test("keeps the offline status clear of the editor's controls wherever the page is scrolled, so each takes its own clicks", async ({
  page,
}) => {
  test.setTimeout(DRAW_MS * 2);
  await page.setViewportSize(PAGE_SIZE);
  await page.goto("./#/model/flocking");
  const source = page.getByRole("region", { name: "Model source" });
  await source
    .getByRole("radiogroup", { name: "Source language" })
    .getByText("Python", { exact: true })
    .click();
  await drawn(source, "py");
  const notice = page.getByTestId("offline-status");
  await expect(notice).toBeVisible({ timeout: DRAW_MS });
  const editor = source.getByRole("region", { name: "Model editor" });
  const controls = [
    source.getByRole("button", { name: "Run in Python" }),
    source.getByRole("radiogroup", { name: "Source language" }),
    editor.getByRole("radiogroup", { name: "View" }),
    // The zoom controls sit at the workspace's lower right, where a notice at the window's lower right lands.
    editor.getByRole("button", { name: "Zoom in" }),
  ];
  // Each control is scrolled to the foot of the window, where a notice fixed or stuck there would cover it; a trial click cannot show this, since it scrolls a covered target elsewhere until it is clear.
  const overlaps = await controls.reduce<Promise<string[]>>(async (previous, control) => {
    const found = await previous;
    await footOf(control);
    const covered = await overlapping(control, [notice]);

    return covered ? [...found, String(control)] : found;
  }, Promise.resolve([]));
  expect(overlaps).toEqual([]);
});

test("moves the minimap's frame with the part of the workspace in view", async ({ page }) => {
  test.setTimeout(DRAW_MS * 2);
  await page.setViewportSize(PAGE_SIZE);
  await page.goto("./#/model/flocking");
  const source = page.getByRole("region", { name: "Model source" });
  await drawn(source, "ts");
  const frame = source.locator(".blockly-minimap mask rect[fill='black']");
  await expect(frame).toHaveAttribute("width", /^[1-9]/u);
  const before = await frame.getAttribute("transform");
  if (before === null) {
    throw new Error("the minimap's frame has no position");
  }
  // The minimap pans the workspace with the arrow keys.
  await source.locator(".blockly-minimap").focus();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect(frame).not.toHaveAttribute("transform", before);
  await expect(frame).not.toHaveAttribute("transform", /NaN/u);
});

test("draws the program's blocks in miniature in the minimap", async ({ page }) => {
  test.setTimeout(DRAW_MS * 2);
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") {
      errors.push(message.text());
    }
  });
  page.on("pageerror", (error) => {
    errors.push(error.message);
  });
  await page.setViewportSize(PAGE_SIZE);
  await page.goto("./#/model/flocking");
  const source = page.getByRole("region", { name: "Model source" });
  await drawn(source, "ts");
  // The minimap mirrors the workspace: each block drawn there is a path in its own block canvas, and at least one must be drawn inside the minimap's own box large enough to be seen, not as a line a pixel wide or off its edge.
  const minimap = source.locator(".blockly-minimap");
  await expect
    .poll(
      async () => {
        const frame = await minimap.boundingBox();
        const boxes = await Promise.all(
          (await minimap.locator(".blocklyBlockCanvas .blocklyPath").all()).map(async (path) =>
            path.boundingBox(),
          ),
        );

        return boxes.filter(
          (box) =>
            frame !== null &&
            box !== null &&
            box.width >= LEGIBLE_PX &&
            box.height >= LEGIBLE_PX &&
            box.x < frame.x + frame.width &&
            frame.x < box.x + box.width &&
            box.y < frame.y + frame.height &&
            frame.y < box.y + box.height,
        ).length;
      },
      { timeout: DRAW_MS },
    )
    .toBeGreaterThan(0);
  await page.screenshot({ path: join(SHOTS, `${test.info().project.name}-minimap.png`) });
  expect(errors).toEqual([]);
});
