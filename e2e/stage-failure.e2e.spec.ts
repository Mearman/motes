import { mkdirSync } from "node:fs";
import { join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect } from "@playwright/test";
import type { Locator } from "@playwright/test";
import { FAILING_STEPS, failingModel, FAILS_AFTER } from "../test/support/failing-models.ts";
import { codeLink } from "./support/code-links.ts";
import { moveSource } from "./support/dock.ts";
import { settleColours } from "./support/settle.ts";
import { test } from "./support/stall-diagnostics.ts";

const SCREENSHOTS = join(import.meta.dirname, "screenshots");
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
/** A window wide enough for the three views beside the world. */
const WIDE = { height: 1080, width: 1920 };
/** Opening the model page and building the world on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;
/** A tick past the one the link opens at, which the failing statement is put off to. */
const LATER = 99;

/** What a model that fails in each place says and shows: its message, the first line of the declaration at fault and of the step in each language, and the blocks of the two. */
const PLACES = [
  {
    blocks: ["b/rules/1", "b/rules/1/body/0/clauses/0/body/0"],
    message: 'The rule "graze" failed: pick needs a non-empty list',
    place: "rule",
    python: ['@grazing.rule("graze"', "found = pick(me.occupants(cow))"],
    typescript: ['grazing.rule("graze"', FAILING_STEPS.rule],
  },
  {
    blocks: ["b/rules/1", "b/routines/0/e"],
    message: 'The rule "graze" failed: ',
    place: "routine",
    python: ['@grazing.rule("graze"', "item_at(seen, index) + 1"],
    typescript: ['grazing.rule("graze"', FAILING_STEPS.routine],
  },
  {
    blocks: ["b/setup", "b/setup/body/0"],
    message: "The setup failed: pick needs a non-empty list",
    place: "setup",
    python: ["@grazing.setup(", "stray = pick(cow.all())"],
    typescript: ["grazing.setup(", FAILING_STEPS.setup],
  },
] as const;

/**
 * Expects the errors marked in a code view to be on some lines and no others.
 * @param code - The code view.
 * @param lines - How each marked line starts, after its indentation.
 */
async function expectMarked(code: Readonly<Locator>, lines: readonly string[]): Promise<void> {
  const marked = code.locator(".cm-line:has(.cm-lintRange-error)");
  await expect(marked).toHaveCount(lines.length);
  await Promise.all(
    lines.map(async (line) => {
      await expect(marked.filter({ hasText: line })).toHaveCount(1);
    }),
  );
}

for (const { blocks, message, place, python, typescript } of PLACES) {
  test(`says which part of a model failed on the stage and marks it in the three views: a failure in its ${place}`, async ({
    page,
  }, info) => {
    await page.setViewportSize(WIDE);
    await page.goto(`/${await codeLink("typescript", { source: failingModel(place) })}`);
    await expect(page.getByRole("alert").filter({ hasText: "The model stopped" })).toContainText(
      message,
      { timeout: OPEN_MS },
    );
    await moveSource(page, "main");
    const editor = page.getByRole("region", { name: "Model editor" });
    const drawn = editor.locator('[data-ready="true"]');
    await expect(drawn).toBeVisible({ timeout: OPEN_MS });
    const code = editor.getByRole("textbox", { name: "TypeScript" });
    await expectMarked(code, typescript);
    await expectMarked(editor.getByRole("textbox", { name: "Python" }), python);
    await Promise.all(
      blocks.map(async (id) => {
        await expect(drawn.locator(`[data-id="${id}"] > .blocklyWarningIcon`)).toBeVisible();
      }),
    );
    await settleColours(page);
    mkdirSync(SCREENSHOTS, { recursive: true });
    await page.screenshot({
      path: join(SCREENSHOTS, `${info.project.name}-stage-failure-${place}.png`),
    });
    const results = await new AxeBuilder({ page })
      .include('[aria-label="Model editor"]')
      .withTags(WCAG_TAGS)
      .analyze();
    expect(results.violations.map((violation) => `${violation.id}: ${violation.help}`)).toEqual([]);
    if (place !== "rule") {
      return;
    }

    // Putting the failure off to a tick after the one shown lets the world be built, which takes the marks away.
    await code
      .locator(".cm-line")
      .filter({ hasText: `tick() >= ${String(FAILS_AFTER)}` })
      .locator("span", { hasText: new RegExp(`^${String(FAILS_AFTER)}$`, "u") })
      .dblclick();
    await page.keyboard.insertText(String(LATER));
    await expect(page.getByRole("alert").filter({ hasText: "The model stopped" })).toHaveCount(0, {
      timeout: OPEN_MS,
    });
    await expect(editor.locator(".cm-lintRange-error")).toHaveCount(0);
    await expect(drawn.locator(".blocklyWarningIcon")).toHaveCount(0);
  });
}
