import { mkdirSync } from "node:fs";
import { join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { FAILING_STEPS, failingModel, FAILS_AFTER } from "../test/support/failing-models.ts";
import { codeLink } from "./support/code-links.ts";
import { moveSource } from "./support/dock.ts";
import { settleColours } from "./support/settle.ts";
import { test } from "./support/stall-diagnostics.ts";
import { scrollToLineEnds, showOnly, sidewaysOf, viewFrame, VIEWS } from "./support/views.ts";

const SCREENSHOTS = join(import.meta.dirname, "screenshots");
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
/** A window wide enough for the three views beside the world. */
const WIDE = { height: 1080, width: 1920 };
/** Opening the model page and building the world on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;
/** A tick past the one the link opens at, which the failing statement is put off to. */
const LATER = 99;
/** A small laptop, whose source beside the world is narrower than the program's longest line. */
const LAPTOP = { height: 800, width: 1280 };
/** A phone, where the world and the source are shown one at a time. */
const PHONE = { height: 812, width: 375 };
/** How many rules stand before the one that fails, enough that no view opens with it in sight. */
const FAR = 60;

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
    // A setup fails before there is a world, and a rule in one that was built.
    const heading = place === "setup" ? "The model did not start" : "The model stopped";
    await page.setViewportSize(WIDE);
    await page.goto(`/${await codeLink("typescript", { source: failingModel(place) })}`);
    await expect(page.getByRole("alert").filter({ hasText: heading })).toContainText(message, {
      timeout: OPEN_MS,
    });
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
    await expect(page.getByRole("alert").filter({ hasText: heading })).toHaveCount(0, {
      timeout: OPEN_MS,
    });
    await expect(editor.locator(".cm-lintRange-error")).toHaveCount(0);
    await expect(drawn.locator(".blocklyWarningIcon")).toHaveCount(0);
  });
}

/**
 * Expects a view to show the step the rule failed at, scrolled to.
 * @param page - The page.
 * @param view - The view.
 */
async function expectInSight(page: Page, view: (typeof VIEWS)[number]): Promise<void> {
  const frame = viewFrame(page, view);
  await expect(
    view === "Blocks"
      ? frame.locator(`[data-id="b/rules/${String(FAR + 1)}/body/0/clauses/0/body/0"]`)
      : frame
          .locator(".cm-line:has(.cm-lintRange-error)")
          .filter({ hasText: "pick(me.occupants(cow))" }),
  ).toBeInViewport({ timeout: OPEN_MS });
}

for (const view of VIEWS) {
  test(`scrolls the ${view} view to where the model failed as it is shown, and again when the alert's button asks`, async ({
    page,
  }) => {
    await page.setViewportSize(PHONE);
    await page.goto(`/${await codeLink("typescript", { source: failingModel("rule", FAR) })}`);
    const alert = page.getByRole("alert").filter({ hasText: "The model stopped" });
    await expect(alert).toBeVisible({ timeout: OPEN_MS });
    const show = page.getByRole("radiogroup", { name: "Show" });
    await show.getByText("Source", { exact: true }).click();
    await showOnly(page, view);
    await expectInSight(page, view);
    // The first problem is said in words under the view, not by a mark in its margin alone.
    await expect(viewFrame(page, view).locator('[data-note="problem"]')).toContainText(
      "pick needs a non-empty list",
    );

    await show.getByText("World", { exact: true }).click();
    await alert.getByRole("button", { name: "Show in source" }).click();
    await expect(show.getByRole("radio", { name: "Source" })).toBeChecked();
    await expectInSight(page, view);
  });
}

for (const view of ["TypeScript", "Python"] as const) {
  test(`shows where the model failed from the start of its line, however far the ${view} beside the world was scrolled sideways`, async ({
    page,
  }) => {
    await page.setViewportSize(LAPTOP);
    await page.goto(`/${await codeLink("typescript", { source: failingModel("rule", FAR) })}`);
    const alert = page.getByRole("alert").filter({ hasText: "The model stopped" });
    await expect(alert).toBeVisible({ timeout: OPEN_MS });
    await showOnly(page, view);
    await expectInSight(page, view);
    await scrollToLineEnds(page, view);
    await alert.getByRole("button", { name: "Show in source" }).click();
    await expect.poll(async () => sidewaysOf(page, view)).toBe(0);
    await expectInSight(page, view);
  });
}

test("a model that stopped cannot be played, says why, and names the tick it stopped after", async ({
  page,
}) => {
  await page.goto(`/${await codeLink("typescript", { source: failingModel("rule") })}`);
  const alert = page.getByRole("alert").filter({ hasText: "The model stopped" });
  await expect(alert).toContainText(`The model stopped after tick ${String(FAILS_AFTER)}`, {
    timeout: OPEN_MS,
  });
  const play = page.getByRole("button", { name: "Play" });
  await expect(play).toBeDisabled();
  await expect(play).toHaveAccessibleDescription(/another seed or another parameter value/u);
  await expect(page.getByRole("button", { name: "Run model" })).toBeDisabled();
  // What is drawn, read out and scrubbed to is the tick the alert names, not an empty world at tick 0.
  await expect(page.getByRole("img", { name: `at tick ${String(FAILS_AFTER)}` })).toBeVisible();
  await expect(page.getByTestId("metrics")).toContainText(`Tick ${String(FAILS_AFTER)}`);
  const scrubber = page.locator('[role="slider"][aria-label="Tick"]');
  await expect(scrubber).toHaveAttribute("aria-valuenow", String(FAILS_AFTER));
  await expect(play).toHaveAccessibleDescription(/stopped at this tick/u);

  // The same for a model that ran, until it came to the tick it fails in.
  await page.goto(`/${await codeLink("typescript", { source: failingModel("rule"), tick: 0 })}`);
  await expect(alert).toHaveCount(0, { timeout: OPEN_MS });
  await expect(play).toBeEnabled({ timeout: OPEN_MS });
  await play.click();
  await expect(alert).toContainText(`The model stopped after tick ${String(FAILS_AFTER)}`, {
    timeout: OPEN_MS,
  });
  await expect(play).toBeDisabled();
});

test("a model that did not build can be kept in My models", async ({ page }) => {
  await page.goto(`/${await codeLink("typescript", { source: failingModel("setup") })}`);
  await expect(page.getByRole("alert").filter({ hasText: "The model did not start" })).toBeVisible({
    timeout: OPEN_MS,
  });
  const save = page.getByRole("button", { name: "Save to My models" });
  await expect(save).toBeEnabled();
  await save.click();
  await expect(page).toHaveURL(/#\/mine\/[\da-f-]+/u);
  await page.reload();
  await expect(page.getByRole("alert").filter({ hasText: "The model did not start" })).toBeVisible({
    timeout: OPEN_MS,
  });
});
