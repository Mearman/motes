import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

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
