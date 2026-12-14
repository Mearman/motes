import { expect, test } from "@playwright/test";
import { createModelWorld } from "@mearman/motes-wasm";
import { fnv1a64 } from "../src/web/index.ts";
import { CODE_ONLY, showOnly, typeProblems, viewFrame } from "./support/views.ts";

/** The model whose source is a program, since the block dialect has no tiers. */
const MODEL = "heavens-river";
const SEED = 1;
/** Few ticks, since the Python runs each interior cell in the interpreter. */
const TICKS = 3;
/** Starting Pyodide and installing the engine in a fresh browser downloads and compiles about fourteen megabytes. */
const PYTHON_START_MS = 180_000;
/** What the panel once said in place of a source, which no page may say. */
const REMOVED_MESSAGES = /built into the engine|no example source|no single-tier block document/u;

test("a model outside the block dialect shows its blocks view as code only and its TypeScript and Python as programs", async ({
  page,
}) => {
  await page.goto(`./#/model/${MODEL}`);
  await showOnly(page, "Blocks");
  const notice = viewFrame(page, "Blocks").getByRole("region", { name: CODE_ONLY });
  await expect(notice).toContainText("is code only");
  await expect(notice).toContainText("no tiers");
  await showOnly(page, "TypeScript");
  const typescript = viewFrame(page, "TypeScript").getByRole("textbox", { name: "TypeScript" });
  await expect(typescript).toContainText("createAtlas");
  expect(await typeProblems(page)).toBe(0);
  await showOnly(page, "Python");
  await expect(viewFrame(page, "Python").getByRole("textbox", { name: "Python" })).toContainText(
    "three-tier coupled atlas",
  );
  await expect(page.getByText(REMOVED_MESSAGES)).toHaveCount(0);
});

test("the Python of a model outside the block dialect runs in Pyodide to the registered model's world", async ({
  page,
}) => {
  test.setTimeout(PYTHON_START_MS);
  await page.goto(`./#/model/${MODEL}`);
  await showOnly(page, "Python");
  const run = viewFrame(page, "Python").getByRole("form", { name: "Run in Python" });
  await run.getByLabel("Seed").fill(String(SEED));
  await run.getByLabel("Ticks").fill(String(TICKS));
  await run.getByRole("button", { name: "Run in Python" }).click();
  using registered = createModelWorld(MODEL, {}, SEED);
  registered.run(TICKS);
  await expect(run.getByRole("status")).toHaveText(
    `Tick ${String(TICKS)}, snapshot digest ${fnv1a64(registered.serialise())}`,
    { timeout: PYTHON_START_MS },
  );
});
