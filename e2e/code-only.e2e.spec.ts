import AxeBuilder from "@axe-core/playwright";
import { expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { createModelWorld } from "@mearman/motes-wasm";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { build as buildLife } from "../examples/typescript/model/life.ts";
import { decodeState, deflateCodec, fnv1a64 } from "../src/web/index.ts";
import { diskTemplates } from "../test/support/documents.ts";
import type { ViewerState } from "../src/web/index.ts";
import {
  CODE_HEADINGS,
  CODE_SEED,
  CODE_SOURCES,
  CODE_TICKS,
  RUN_PREFIX,
  codeLink,
  probedSource,
} from "./support/code-links.ts";
import { settleColours } from "./support/settle.ts";
import { test } from "./support/stall-diagnostics.ts";

const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
/** A window wide enough for the source beside the world. */
const WIDE = { height: 1080, width: 1920 };
/** Opening the model page and building the world on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;
/** Starting Pyodide and installing the engine in a fresh browser downloads and compiles about fourteen megabytes. */
const PYTHON_START_MS = 180_000;
/** Values a link holds that are not the model's own. */
const LINK_DENSITY = 0.1;
const LINK_SIZE = 32;
/** What the run form reports of a run that ends with a world. */
const RAN = new RegExp(`^Tick ${String(CODE_TICKS)}, snapshot digest [0-9a-f]{16}$`, "u");
/** What the source panel says in place of the blocks a model written as code does not have. */
const NO_BLOCKS = /^No blocks: this code is outside the block dialect at line \d+/u;

/**
 * The state an address holds, read with the library's own decoder.
 * @param url - The page's address.
 * @returns The state, or `undefined` before the address holds a run.
 */
async function stateOf(url: string): Promise<ViewerState | undefined> {
  const { hash } = new URL(url);

  return hash.startsWith(RUN_PREFIX)
    ? decodeState(hash.slice(RUN_PREFIX.length), deflateCodec, diskTemplates)
    : undefined;
}

/**
 * Checks the page opened from a link to a model written as code shows its one language in the source panel with no blocks, saying why.
 * @param page - The page.
 * @param language - The code's language, which names its code view.
 * @returns The source panel.
 */
async function codeShown(page: Page, language: "Python" | "TypeScript"): Promise<Locator> {
  const source = page.getByRole("region", { name: "Model source" });
  await expect(source.getByRole("textbox", { name: language })).toContainText("Game of Life", {
    timeout: OPEN_MS,
  });
  // One language and no block view: one code view, no choice of views, no blocks, and a line saying why in their place.
  await expect(source.locator(".cm-editor")).toHaveCount(1);
  await expect(source.getByRole("group", { name: "Views" })).toHaveCount(0);
  await expect(source.getByRole("button", { name: "Blocks" })).toHaveCount(0);
  await expect(source.locator(".blocklySvg")).toHaveCount(0);
  await expect(source.getByText(NO_BLOCKS)).toBeVisible();

  return source;
}

/**
 * The digest of the world the TypeScript model builds in Node on the WebAssembly engine, from the same source and seed the link holds, after its ticks.
 * @returns The digest of its snapshot.
 */
function typescriptDigest(): string {
  using world = buildLife(CODE_SEED);
  world.run(CODE_TICKS);

  return fnv1a64(world.serialise());
}

/**
 * Runs the model on the stage and reads the digest of the world it builds at the link's tick.
 * @param page - The page.
 * @param from - The part of the page to start it from: the source panel, or the stage itself.
 * @param start - How long the runner may take to start and draw the world.
 * @returns The digest the stage shows.
 */
async function runOnStage(page: Page, from: Readonly<Locator>, start = OPEN_MS): Promise<string> {
  await from.getByRole("button", { exact: true, name: /^Run(?: the code)?$/u }).click();
  await expect(page.getByTestId("metrics")).toContainText(`Tick ${String(CODE_TICKS)}`, {
    timeout: start,
  });
  const digest = page.getByRole("status", { name: "Snapshot digest" });
  await expect(digest).toHaveText(/^[0-9a-f]{16}$/u);

  return (await digest.textContent()) ?? "";
}

for (const scheme of ["light", "dark"] as const) {
  for (const language of ["typescript", "python"] as const) {
    test(`a model written in ${language} outside the dialect opens from its link as code alone in the ${scheme} scheme, with no accessibility violations`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize(WIDE);
      const errors: string[] = [];
      page.on("pageerror", (error) => {
        errors.push(error.message);
      });
      await page.goto(`/${await codeLink(language)}`);
      await expect(
        page.getByRole("heading", { exact: true, level: 1, name: CODE_HEADINGS[language] }),
      ).toBeVisible({ timeout: OPEN_MS });
      await codeShown(page, language === "python" ? "Python" : "TypeScript");
      await settleColours(page);
      const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
      expect(results.violations.map((violation) => `${violation.id}: ${violation.help}`)).toEqual(
        [],
      );
      expect(errors).toEqual([]);
    });
  }
}

test("a model written in TypeScript outside the dialect runs on the stage from its link to the world its source builds, and its address reopens the same world", async ({
  page,
}) => {
  await page.setViewportSize(WIDE);
  const expected = typescriptDigest();
  await page.goto(`/${await codeLink("typescript")}`);
  const source = await codeShown(page, "TypeScript");
  expect(await runOnStage(page, source)).toBe(expected);
  // The model names itself once its code has run.
  await expect(
    page.getByRole("heading", { exact: true, level: 1, name: "Game of Life" }),
  ).toBeVisible();
  // The address keeps the code, so the world it names is this one.
  await expect
    .poll(async () => (await stateOf(page.url()))?.model, { timeout: OPEN_MS })
    .toEqual({ kind: "source", source: CODE_SOURCES.typescript });

  await page.reload();
  await codeShown(page, "TypeScript");
  expect(await runOnStage(page, page.getByRole("region", { name: "Model pane" }))).toBe(expected);
});

test("the TypeScript a link carries runs without the site's storage or the browser's network calls, on the stage and while it is described", async ({
  page,
}) => {
  await page.setViewportSize(WIDE);
  await page.goto(`/${await codeLink("typescript", { source: probedSource("typescript") })}`);
  const source = await codeShown(page, "TypeScript");
  // The probe throws, naming what it reached, wherever it runs with an outward capability in reach: in the worker that reads its definition, and on the stage. The world builds only where it reaches none.
  expect(await runOnStage(page, source)).toBe(typescriptDigest());
});

test("the Python a link carries runs without the site's storage or the browser's network calls, on the stage and while it is described", async ({
  page,
}) => {
  test.setTimeout(PYTHON_START_MS * 2);
  await page.setViewportSize(WIDE);
  await page.goto(`/${await codeLink("python", { source: probedSource("python") })}`);
  const source = await codeShown(page, "Python");
  // As for TypeScript, the probe throws wherever it reaches an outward capability, so the world builds only where neither Pyodide has one.
  expect(await runOnStage(page, source, PYTHON_START_MS)).toBe(typescriptDigest());
});

test("TypeScript that builds a World with the engine alone opens as code, saying why the stage cannot run it", async ({
  page,
}) => {
  await page.setViewportSize(WIDE);
  const engineOnly = readFileSync(
    join(import.meta.dirname, "..", "test", "fixtures", "code", "engine-only.ts"),
    "utf8",
  );
  await page.goto(`/${await codeLink("typescript", { source: engineOnly })}`);
  const source = page.getByRole("region", { name: "Model source" });
  await expect(source.getByRole("textbox", { name: "TypeScript" })).toContainText("createWorld", {
    timeout: OPEN_MS,
  });
  await expect(source.locator(".blocklySvg")).toHaveCount(0);
  await expect(source.getByText(NO_BLOCKS)).toBeVisible();
  await expect(source.getByRole("button", { exact: true, name: "Run the code" })).toHaveCount(0);
  await expect(page.getByText(/gives the stage no layers or metrics to draw/u)).toBeVisible();
});

test("a model written in Python outside the dialect runs on the stage from its link at the link's values, plays, and its address reopens the same world", async ({
  page,
}) => {
  test.setTimeout(PYTHON_START_MS * 2);
  await page.setViewportSize(WIDE);
  const values = { density: LINK_DENSITY, size: LINK_SIZE };
  // The Python model reproduces the registered Game of Life, which the WebAssembly engine runs here as the reference.
  using reference = createModelWorld("life", values, CODE_SEED);
  reference.run(CODE_TICKS);
  const expected = fnv1a64(reference.serialise());

  await page.goto(`/${await codeLink("python", { values })}`);
  const source = await codeShown(page, "Python");
  await expect(source.getByRole("form", { name: "Run in Python" })).toHaveCount(0);
  expect(await runOnStage(page, source, PYTHON_START_MS)).toBe(expected);
  await expect(
    page.getByRole("heading", { exact: true, level: 1, name: "Game of Life" }),
  ).toBeVisible();
  await expect
    .poll(async () => (await stateOf(page.url()))?.model, { timeout: OPEN_MS })
    .toEqual({ kind: "source", source: CODE_SOURCES.python });
  expect((await stateOf(page.url()))?.values).toMatchObject(values);

  await page.reload();
  const reopened = await codeShown(page, "Python");
  expect(await runOnStage(page, reopened, PYTHON_START_MS)).toBe(expected);
  await page
    .getByRole("toolbar", { name: "Run controls" })
    .getByRole("button", { exact: true, name: "Step" })
    .click();
  await expect(page.getByTestId("metrics")).toContainText(`Tick ${String(CODE_TICKS + 1)}`);
  reference.run(1);
  await expect(page.getByRole("status", { name: "Snapshot digest" })).toHaveText(
    fnv1a64(reference.serialise()),
  );
});

test("Python that builds a World with the engine alone opens as code, saying why the stage cannot run it, and runs from the source panel", async ({
  page,
}) => {
  test.setTimeout(PYTHON_START_MS * 2);
  await page.setViewportSize(WIDE);
  const engineOnly = readFileSync(
    join(import.meta.dirname, "..", "test", "fixtures", "code", "engine_only.py"),
    "utf8",
  );
  /** Runs the form at the link's seed and tick and reads what it reports. */
  const runForm = async (): Promise<string | null> => {
    const form = page
      .getByRole("region", { name: "Model source" })
      .getByRole("form", { name: "Run in Python" });
    await expect(form.getByLabel("Seed")).toHaveValue(String(CODE_SEED), { timeout: OPEN_MS });
    await expect(form.getByLabel("Ticks")).toHaveValue(String(CODE_TICKS));
    await form.getByRole("button", { name: "Run in Python" }).click();
    const outcome = form.getByRole("status");
    await expect(outcome).toHaveText(RAN, { timeout: PYTHON_START_MS });

    return outcome.textContent();
  };
  await page.goto(`/${await codeLink("python", { source: engineOnly })}`);
  await expect(page.getByText(/gives the stage no layers or metrics to draw/u)).toBeVisible({
    timeout: OPEN_MS,
  });
  await expect(page.getByRole("button", { exact: true, name: "Run the code" })).toHaveCount(0);
  const outcome = await runForm();
  await expect
    .poll(async () => (await stateOf(page.url()))?.model, { timeout: OPEN_MS })
    .toEqual({ kind: "source", source: engineOnly });
  await page.reload();
  expect(await runForm()).toBe(outcome);
});
