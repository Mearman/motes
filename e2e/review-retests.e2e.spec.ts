import { expect } from "@playwright/test";
import { printTypeScript } from "../src/document/index.ts";
import { diskTemplates } from "../test/support/documents.ts";
import { failingModel } from "../test/support/failing-models.ts";
import { test } from "./support/stall-diagnostics.ts";
import { codeLink } from "./support/code-links.ts";
import { openModel, openSourceView } from "./support/floating-steps.ts";
import { textProblems } from "./support/page-contrast.ts";
import { pageReady } from "./support/page-ready.ts";
import { settleColours } from "./support/settle.ts";

/** Opening a page and building its world on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;
/** A run length far from a new experiment's, so the window suggested for it differs. */
const LONGER_TICKS = "2000";

/**
 * The Game of Life with its sides worked out from its size by a constant, which is whole at its own size and at no size that four does not divide.
 * @returns The code.
 * @throws Error when the library has no Game of Life, or its code has no sides to replace.
 */
async function lifeWithSide(): Promise<string> {
  const life = await diskTemplates("life");
  if (life === undefined) {
    throw new Error("the library has no Game of Life");
  }
  const printed = printTypeScript(life).text;
  const source = printed
    .replace(
      /^(?<size>const size = (?<model>\w+)\..*)$/mu,
      '$<size>\nconst side = $<model>.constant("side", () => size.value / 4);',
    )
    .replace(/torus\(\[size, size\]/u, "torus([side, side]");
  if (!source.includes("torus([side, side]")) {
    throw new Error(`the Game of Life's sides are not where this check expects them:\n${printed}`);
  }

  return source;
}

test("the world of an earlier version is greyed and said to be one when a constant gives a bad size", async ({
  page,
}) => {
  await openModel(page, await codeLink("typescript", { source: await lifeWithSide(), tick: 0 }));
  await page.getByRole("textbox", { name: "size" }).fill("50");
  await expect(
    page.getByRole("alert").filter({ hasText: "The model did not start" }).first(),
  ).toBeVisible({ timeout: OPEN_MS });
  const stale = page.locator("[data-stale]");
  await expect(stale).toBeVisible();
  await expect(stale).toHaveCSS("filter", "grayscale(1)");
  await expect(
    page.getByText(/from the last version of the model that built/u).first(),
  ).toBeVisible();
});

test("the window a run is observed over follows a later change of its ticks", async ({ page }) => {
  await page.goto("/#/experiments/model/life");
  await pageReady(page, "Experiment: Game of Life", OPEN_MS);
  await page.getByRole("checkbox", { name: "Observe each run on its way" }).check();
  const between = page.getByRole("textbox", { name: "Ticks between samples" });
  const suggested = await between.inputValue();
  await page.getByLabel("Ticks per run").fill(LONGER_TICKS);
  await page.keyboard.press("Tab");
  await expect(between).not.toHaveValue(suggested);
});

test("the button on a routine's block gives it a parameter", async ({ page }) => {
  await openModel(page, await codeLink("typescript", { source: failingModel("routine") }));
  await openSourceView(page, "Blocks");
  const routine = page.locator('[data-id="b/routines/0"]');
  await expect(routine).toBeVisible({ timeout: OPEN_MS });
  // A parameter is drawn as the word "input" and its name, and the model's routine starts with none.
  await expect(routine).not.toContainText("input");
  await routine
    .locator(":scope > .blocklyImageField, :scope > g > .blocklyImageField")
    .first()
    .click();
  await expect(routine).toContainText("input");
});

for (const scheme of ["light", "dark"] as const) {
  test(`a closed choice of a model's parameters and the words around it contrast with their background in the ${scheme} scheme`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await openModel(page, "#/model/forest-fire");
    await expect(page.getByRole("combobox", { name: "neighbourhood" })).toBeVisible();
    await settleColours(page);
    expect(await textProblems(page)).toEqual([]);
  });
}
