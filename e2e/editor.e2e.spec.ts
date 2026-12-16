import { mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import type { Page } from "@playwright/test";
import { vanillaExtractPlugin } from "@vanilla-extract/esbuild-plugin";
import { build } from "esbuild";
import { PYTHON_GRAMMAR, TREE_SITTER_RUNTIME } from "../src/blocks/index.ts";

const ROOT = join(import.meta.dirname, "..");
const LIFE_PATH = "examples/typescript/life.ts";
const LIFE = readFileSync(join(ROOT, LIFE_PATH), "utf8");
const SCREENSHOTS = join(import.meta.dirname, "screenshots");
const SIZE_BEFORE = "const SIZE_DEFAULT = 48;";
const SIZE_AFTER = "const SIZE_DEFAULT = 64;";
const SIZE_FIELD = "48";
const PAGE_SIZE = { height: 900, width: 1400 };

/** The editor bundled for a blank page: its script and its styles. */
interface Bundle {
  readonly script: string;
  readonly styles: string;
}

/**
 * Bundles the editor as the model page would load it, with the library resolved to its sources and the theme's vanilla-extract styles compiled, as the app's build compiles them.
 * @returns The script and the stylesheet.
 */
async function bundle(): Promise<Bundle> {
  const result = await build({
    alias: { "@mearman/motes/blocks": join(ROOT, "src", "blocks", "index.ts") },
    bundle: true,
    // The app's base, which Vite defines for the build and the editor serves Blockly's media below.
    define: {
      "import.meta.env.BASE_URL": JSON.stringify("/"),
      "process.env.NODE_ENV": JSON.stringify("production"),
    },
    entryPoints: [join(ROOT, "app", "e2e", "editor-entry.tsx")],
    format: "iife",
    jsx: "automatic",
    outdir: join(ROOT, "app", "e2e", "bundle"),
    platform: "browser",
    plugins: [vanillaExtractPlugin()],
    target: "es2023",
    write: false,
  });
  const script = result.outputFiles.find((file) => file.path.endsWith(".js"))?.text;
  const styles = result.outputFiles.find((file) => file.path.endsWith(".css"))?.text;
  if (script === undefined || styles === undefined) {
    throw new Error("the bundle produced no script or no stylesheet");
  }

  return { script, styles };
}

/**
 * Loads the bundled editor into the page: its styles, then its script.
 * @param page - The blank page.
 */
async function loadEditor(page: Page): Promise<void> {
  const { script, styles } = await bundle();
  await page.addStyleTag({ content: styles });
  await page.addScriptTag({ content: script });
}

async function editorSource(page: Page): Promise<unknown> {
  return page.evaluate("globalThis.motesEditor.source");
}

async function show(page: Page, view: string): Promise<void> {
  await page.getByRole("radiogroup", { name: "View" }).getByText(view, { exact: true }).click();
  await expect(page.getByRole("radio", { name: view })).toBeChecked();
}

test("switches the Game of Life between blocks and code without changing it, and prints a block edit", async ({
  page,
}, info) => {
  mkdirSync(SCREENSHOTS, { recursive: true });
  const shot = (name: string): string => join(SCREENSHOTS, `${info.project.name}-${name}.png`);
  const errors: string[] = [];
  page.on("pageerror", (error) => {
    errors.push(`${error.message} ${error.stack ?? ""}`);
  });
  await page.setViewportSize(PAGE_SIZE);
  await page.goto("about:blank");
  await page.evaluate(
    ([fileName, source]) => {
      Reflect.set(globalThis, "motesFileName", fileName);
      Reflect.set(globalThis, "motesSource", source);
    },
    [LIFE_PATH, LIFE],
  );
  await loadEditor(page);

  const editor = page.getByRole("region", { name: "Model editor" });
  await expect(editor, errors.join("\n")).toBeVisible();
  await expect(page.locator(".blocklyDraggable").first()).toBeVisible();
  await expect(editor.getByTestId("editor-status")).toHaveText("No syntax errors");
  await page.screenshot({ path: shot("blocks") });

  // The views are switched one after another, each switch checked before the next.
  await ["Code", "Split", "Blocks", "Code", "Blocks"].reduce(async (previous, view) => {
    await previous;
    await show(page, view);
    expect(await editorSource(page)).toBe(LIFE);
  }, Promise.resolve());
  await show(page, "Code");
  await expect(page.locator(".cm-content")).toContainText(SIZE_BEFORE);
  await page.screenshot({ path: shot("code") });

  await show(page, "Blocks");
  const field = page
    .locator(".blocklyEditableField", { hasText: new RegExp(`^${SIZE_FIELD}$`, "u") })
    .first();
  // The block is found with the workspace search, which scrolls it into view.
  await editor.getByRole("button", { name: "Find" }).click();
  const search = page
    .locator(".blockly-ws-search-input input, input.blockly-ws-search-input")
    .first();
  await search.fill(SIZE_FIELD);
  await search.press("Enter");
  await field.click();
  const input = page.locator("input.blocklyHtmlInput");
  await expect(input).toBeVisible();
  await input.fill("64");
  await input.press("Enter");
  await expect.poll(async () => editorSource(page)).toBe(LIFE.replace(SIZE_BEFORE, SIZE_AFTER));
  await page.screenshot({ path: shot("edited") });

  await show(page, "Split");
  await expect(page.locator(".cm-content")).toContainText(SIZE_AFTER);
  await page.screenshot({ path: shot("split") });
  expect(await editorSource(page)).toBe(LIFE.replace(SIZE_BEFORE, SIZE_AFTER));
  expect(errors).toEqual([]);
});

const LIFE_PYTHON_PATH = "examples/python/life.py";
const LIFE_PYTHON = readFileSync(join(ROOT, LIFE_PYTHON_PATH), "utf8");
const DENSITY_BEFORE = "DENSITY_DEFAULT = 0.3";
const DENSITY_AFTER = "DENSITY_DEFAULT = 0.4";
const DENSITY_FIELD = "0.3";

/** The files Python's parser loads, as base64 by their package paths, since the bundle runs in a blank page with nothing to fetch from. */
function pythonAssets(): Record<string, string> {
  const resolve = createRequire(import.meta.url).resolve;

  return Object.fromEntries(
    [TREE_SITTER_RUNTIME, PYTHON_GRAMMAR].map((path) => [
      path,
      readFileSync(resolve(path)).toString("base64"),
    ]),
  );
}

test("loads Python's parser in the browser and switches the Python Game of Life between blocks and code without changing it", async ({
  page,
}, info) => {
  mkdirSync(SCREENSHOTS, { recursive: true });
  const shot = (name: string): string =>
    join(SCREENSHOTS, `${info.project.name}-python-${name}.png`);
  const errors: string[] = [];
  page.on("pageerror", (error) => {
    errors.push(`${error.message} ${error.stack ?? ""}`);
  });
  await page.setViewportSize(PAGE_SIZE);
  await page.goto("about:blank");
  await page.evaluate(
    ([fileName, source, assets]) => {
      Reflect.set(globalThis, "motesFileName", fileName);
      Reflect.set(globalThis, "motesSource", source);
      Reflect.set(globalThis, "motesAssets", assets);
    },
    [LIFE_PYTHON_PATH, LIFE_PYTHON, pythonAssets()] as const,
  );
  await loadEditor(page);

  const editor = page.getByRole("region", { name: "Model editor" });
  await expect(editor, errors.join("\n")).toBeVisible();
  await expect(editor.getByRole("combobox")).toHaveValue("py");
  await expect(editor.getByTestId("editor-status")).toHaveText("No syntax errors");
  await expect(page.locator(".blocklyDraggable").first()).toBeVisible();
  await page.screenshot({ path: shot("blocks") });

  await ["Code", "Split", "Blocks", "Code", "Blocks"].reduce(async (previous, view) => {
    await previous;
    await show(page, view);
    expect(await editorSource(page)).toBe(LIFE_PYTHON);
  }, Promise.resolve());
  await show(page, "Code");
  await expect(page.locator(".cm-content")).toContainText(DENSITY_BEFORE);
  await page.screenshot({ path: shot("code") });

  await show(page, "Blocks");
  const field = page
    .locator(".blocklyEditableField", { hasText: new RegExp(`^${DENSITY_FIELD}$`, "u") })
    .first();
  await editor.getByRole("button", { name: "Find" }).click();
  const search = page
    .locator(".blockly-ws-search-input input, input.blockly-ws-search-input")
    .first();
  await search.fill(DENSITY_FIELD);
  await search.press("Enter");
  await field.click();
  const input = page.locator("input.blocklyHtmlInput");
  await expect(input).toBeVisible();
  await input.fill("0.4");
  await input.press("Enter");
  await expect
    .poll(async () => editorSource(page))
    .toBe(LIFE_PYTHON.replace(DENSITY_BEFORE, DENSITY_AFTER));
  await show(page, "Code");
  await expect(page.locator(".cm-content")).toContainText(DENSITY_AFTER);
  expect(errors).toEqual([]);
});
