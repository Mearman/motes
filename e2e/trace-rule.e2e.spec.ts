import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import {
  FAILING_SIDE,
  FAILING_STEPS,
  failingModel,
  FAILS_AFTER,
} from "../test/support/failing-models.ts";
import { violations } from "./support/axe.ts";
import { codeLink } from "./support/code-links.ts";
import { moveSource } from "./support/dock.ts";
import { settleColours } from "./support/settle.ts";
import { test } from "./support/stall-diagnostics.ts";

const SCREENSHOTS = join(import.meta.dirname, "screenshots");
/** A window wide enough for the three views beside the world. */
const WIDE = { height: 1080, width: 1920 };
/** Opening the model page and building the world on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;

/** What a step of the grazing rule is in the list, in each language and as a block. */
interface Step {
  readonly block: string;
  readonly option: string | RegExp;
  readonly python: string;
  readonly typescript: string;
}

const CONDITION = `tick() >= ${String(FAILS_AFTER)}`;
const RULE = "b/rules/1/body/0";
/** The rule's first steps when its condition holds, in the order it takes them. */
const STEPS: readonly Step[] = [
  {
    block: RULE,
    option: `if (${CONDITION}) {`,
    python: `if ${CONDITION}.0:`,
    typescript: `if (${CONDITION}) {`,
  },
  {
    block: `${RULE}/clauses/0/when/a`,
    option: `tick()${String(FAILS_AFTER)}`,
    python: `if ${CONDITION}.0:`,
    typescript: `if (${CONDITION}) {`,
  },
  {
    block: `${RULE}/clauses/0/when`,
    option: `${CONDITION}true`,
    python: `if ${CONDITION}.0:`,
    typescript: `if (${CONDITION}) {`,
  },
  {
    block: `${RULE}/clauses/0/body/0`,
    option: FAILING_STEPS.rule,
    python: "found = pick(me.occupants(cow))",
    typescript: FAILING_STEPS.rule,
  },
];

/**
 * Picks the first cell of the world, where a rule that fails everywhere fails first, and gives the section that traces a rule there.
 * @param page - The page, on a model.
 * @returns The section.
 */
async function pickCell(page: Page): Promise<Locator> {
  const world = page.getByRole("img", { name: / at tick \d+$/u });
  await expect(world).toBeVisible({ timeout: OPEN_MS });
  const sides = page.getByRole("region", { name: "Left panel" });
  await sides.getByRole("tab", { name: "Inspector" }).click();
  const box = await world.boundingBox();
  if (box === null) {
    throw new Error("the world has no box");
  }
  await world.click({
    position: { x: box.width / FAILING_SIDE / 2, y: box.height / FAILING_SIDE / 2 },
  });
  await expect(page.getByTestId("inspector-readout")).toContainText("Cell 0 at (0, 0)");

  return sides.getByRole("region", { name: "Trace a rule" });
}

/**
 * Expects a step chosen in the list and marked in the three views.
 * @param list - The list of steps.
 * @param editor - The editor of the three views.
 * @param step - The step.
 */
async function expectShown(
  list: Readonly<Locator>,
  editor: Readonly<Locator>,
  step: Step,
): Promise<void> {
  await expect(list.getByRole("option", { selected: true })).toHaveText(step.option);
  await expect(
    editor.getByRole("textbox", { name: "TypeScript" }).locator(".cm-linkedLine").first(),
  ).toContainText(step.typescript);
  await expect(
    editor.getByRole("textbox", { name: "Python" }).locator(".cm-linkedLine").first(),
  ).toContainText(step.python);
  await expect(editor.locator(`[data-linked][data-id="${step.block}"]`)).toBeVisible();
}

test("steps through what a rule computed for the motes in a cell, each step marked in the three views, up to the one that fails", async ({
  page,
}, info) => {
  await page.setViewportSize(WIDE);
  await page.goto(
    `/${await codeLink("typescript", { source: failingModel("rule"), tick: FAILS_AFTER })}`,
  );
  const section = await pickCell(page);
  await moveSource(page, "main");
  const editor = page.getByRole("region", { name: "Model editor" });
  await expect(editor.locator('[data-ready="true"]')).toBeVisible({ timeout: OPEN_MS });
  await section.getByLabel("Rule").selectOption({ label: "graze" });
  await section.getByRole("button", { name: "Trace the next tick" }).click();
  await expect(section.getByRole("status", { name: "Trace" })).toHaveText(
    `Tick ${String(FAILS_AFTER)} to ${String(FAILS_AFTER + 1)}: "graze" visited 1 mote in this cell.`,
  );
  await expect(section.getByRole("alert")).toHaveText(
    "The tick failed: pick needs a non-empty list",
  );

  const list = section.getByRole("listbox", { name: "Steps of graze" });
  await list.focus();
  await STEPS.reduce(async (before, step, index) => {
    await before;
    if (index > 0) {
      await page.keyboard.press("ArrowDown");
    }
    await expectShown(list, editor, step);
    await expect(list).toBeFocused();
  }, Promise.resolve());
  await settleColours(page);
  mkdirSync(SCREENSHOTS, { recursive: true });
  await page.screenshot({ path: join(SCREENSHOTS, `${info.project.name}-trace-rule.png`) });
  await expect(violations(page, '[aria-label="Trace a rule"]')).resolves.toEqual([]);

  await page.keyboard.press("End");
  await expect(list.getByRole("option").last()).toHaveAttribute("aria-selected", "true");
  await expect(list.getByRole("option").last()).toContainText("[]");
  const [first] = STEPS;
  if (first === undefined) {
    throw new Error("the rule has a step");
  }
  await list.getByRole("option").first().click();
  await expectShown(list, editor, first);

  // The traced tick is a world's of its own, so the stage has neither moved nor failed.
  await expect(
    page
      .getByRole("region", { name: "Left panel" })
      .getByRole("row", { exact: true, name: `Tick ${String(FAILS_AFTER)}` }),
  ).toBeVisible();
  await expect(page.getByText("The model stopped")).toHaveCount(0);
});
