import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { build } from "esbuild";

const ROOT = join(import.meta.dirname, "..");
const LIFE_PATH = "src/models/life.ts";
const LIFE = readFileSync(join(ROOT, LIFE_PATH), "utf8");
const SCREENSHOTS = join(import.meta.dirname, "screenshots");
const SIZE_BEFORE = "const SIZE_DEFAULT = 48;";
const SIZE_AFTER = "const SIZE_DEFAULT = 64;";
const SIZE_FIELD = "48";
const PAGE_SIZE = { height: 900, width: 1400 };

/** Bundles the editor as the model page would load it, with the library resolved to its sources. */
async function bundle(): Promise<string> {
  const result = await build({
    alias: { "@mearman/motes/blocks": join(ROOT, "src", "blocks", "index.ts") },
    bundle: true,
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    entryPoints: [join(ROOT, "app", "e2e", "editor-entry.tsx")],
    format: "iife",
    jsx: "automatic",
    platform: "browser",
    target: "es2023",
    write: false,
  });
  const code = result.outputFiles[0]?.text;
  if (code === undefined) {
    throw new Error("the bundle produced no output");
  }

  return code;
}

async function editorSource(page: Page): Promise<unknown> {
  return page.evaluate("globalThis.motesEditor.source");
}

async function show(page: Page, view: string): Promise<void> {
  await page.getByRole("tab", { name: view }).click();
  await expect(page.getByRole("tab", { name: view })).toHaveAttribute("aria-selected", "true");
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
  await page.addScriptTag({ content: await bundle() });

  const editor = page.getByRole("region", { name: "Model editor" });
  await expect(editor, errors.join("\n")).toBeVisible();
  await expect(page.locator(".blocklyDraggable").first()).toBeVisible();
  await expect(editor.locator(".motes-editor-status")).toHaveText("No syntax errors");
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
