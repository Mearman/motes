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
  await expect(editor.getByRole("combobox")).toHaveValue(language, { timeout: DRAW_MS });
  await expect(editor.locator(".motes-editor-status")).not.toHaveText(/^Loading/u, {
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

test("opens a shared flocking link and switches its source between TypeScript and Python, by tab and by the language select, with no error", async ({
  page,
}) => {
  test.setTimeout(SWITCHES * DRAW_MS);
  const faults = await watch(page);
  await page.setViewportSize(PAGE_SIZE);
  await page.goto(`./${FLOCKING_RUN}`);
  const source = page.getByRole("region", { name: "Model source" });
  await drawn(source, "ts");
  const languages = source.getByRole("tablist", { name: "Source language" });
  await languages.getByRole("tab", { name: "Python" }).click();
  await drawn(source, "py");
  await languages.getByRole("tab", { name: "TypeScript" }).click();
  await drawn(source, "ts");
  // The select parses the source shown in another language, keeping the same editor.
  const select = source.getByRole("region", { name: "Model editor" }).getByRole("combobox");
  await select.selectOption("py");
  await drawn(source, "py");
  await select.selectOption("ts");
  await drawn(source, "ts");
  await languages.getByRole("tab", { name: "Python" }).click();
  await drawn(source, "py");
  await select.selectOption("ts");
  await drawn(source, "ts");
  expect(faults.errors).toEqual([]);
});

test("keeps the offline notice and the editor's controls clear of each other wherever the page is scrolled, so each takes its own clicks", async ({
  page,
}) => {
  test.setTimeout(DRAW_MS * 2);
  await page.setViewportSize(PAGE_SIZE);
  await page.goto("./#/model/flocking");
  const source = page.getByRole("region", { name: "Model source" });
  await source
    .getByRole("tablist", { name: "Source language" })
    .getByRole("tab", { name: "Python" })
    .click();
  await drawn(source, "py");
  const notice = page.getByRole("status").filter({ hasText: "Ready to work offline." });
  await expect(notice).toBeVisible({ timeout: DRAW_MS });
  const editor = source.getByRole("region", { name: "Model editor" });
  const controls = [
    source.getByRole("button", { name: "Run in Python" }),
    editor.getByRole("combobox"),
    editor.getByRole("tab", { name: "Blocks" }),
    // The zoom controls sit at the workspace's lower right, where a notice at the window's lower right lands.
    editor.getByRole("button", { name: "Zoom in" }),
  ];
  const scrollbars = await source
    .locator(".blocklyScrollbarHorizontal, .blocklyScrollbarVertical")
    .all();
  // Each control is scrolled to the foot of the window, where a notice fixed or stuck there would cover it; a trial click cannot show this, since it scrolls a covered target elsewhere until it is clear.
  const overlaps = await controls.reduce<Promise<string[]>>(async (previous, control) => {
    const found = await previous;
    await footOf(control);
    const covered = await overlapping(control, [notice]);

    return covered ? [...found, String(control)] : found;
  }, Promise.resolve([]));
  const dismiss = notice.getByRole("button", { name: "Dismiss" });
  await footOf(dismiss);
  expect(overlaps).toEqual([]);
  expect(await overlapping(dismiss, scrollbars)).toBe(false);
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
