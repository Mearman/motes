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
import { ACTIVITY_WIDTH, SIDE_WIDTH } from "../app/src/workbench/sizes.ts";
import { violations } from "./support/axe.ts";
import { codeLink } from "./support/code-links.ts";
import { moveSource } from "./support/dock.ts";
import { settleColours } from "./support/settle.ts";
import { test } from "./support/stall-diagnostics.ts";
import { showOnly } from "./support/views.ts";

/** The middle of a cell along an axis, in cells from its edge. */
const CELL_MIDDLE = 0.5;
const SCREENSHOTS = join(import.meta.dirname, "screenshots");
/** A window wide enough for the three views beside the world. */
const WIDE = { height: 1080, width: 1920 };
/** Opening the model page and building the world on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;

/** What a step of the grazing rule is in the list, which words it as the blocks do while they are shown, in each language and as a block. */
interface Step {
  readonly block: string;
  readonly option: string | RegExp;
  readonly python: string;
  readonly typescript: string;
}

const CONDITION = `tick() >= ${String(FAILS_AFTER)}`;
/** The condition in the words of its block. */
const SHOWN_CONDITION = `tick ≥ ${String(FAILS_AFTER)}`;
const RULE = "b/rules/1/body/0";
/** The rule's first steps when its condition holds, in the order it takes them. */
const STEPS: readonly Step[] = [
  {
    block: RULE,
    option: `if (${SHOWN_CONDITION})`,
    python: `if ${CONDITION}.0:`,
    typescript: `if (${CONDITION}) {`,
  },
  {
    block: `${RULE}/clauses/0/when/a`,
    option: `tick${String(FAILS_AFTER)}`,
    python: `if ${CONDITION}.0:`,
    typescript: `if (${CONDITION}) {`,
  },
  {
    block: `${RULE}/clauses/0/when`,
    option: `${SHOWN_CONDITION}true`,
    python: `if ${CONDITION}.0:`,
    typescript: `if (${CONDITION}) {`,
  },
  {
    block: `${RULE}/clauses/0/body/0`,
    option: /^let found be .*pick from/u,
    python: "found = pick(me.occupants(cow))",
    typescript: FAILING_STEPS.rule,
  },
];

/**
 * Picks a cell of the world, of which the first is where a rule that fails everywhere fails first, and gives the section that traces a rule there.
 * @param page - The page, on a model.
 * @param cell - The cell, the first unless given.
 * @returns The section.
 */
async function pickCell(page: Page, cell = { x: 0, y: 0 }): Promise<Locator> {
  const world = page.getByRole("img", { name: / at tick \d+$/u });
  await expect(world).toBeVisible({ timeout: OPEN_MS });
  const sides = page.getByRole("region", { name: "Left panel" });
  await sides.getByRole("tab", { name: "Inspector" }).click();
  const box = await world.boundingBox();
  if (box === null) {
    throw new Error("the world has no box");
  }
  await world.click({
    position: {
      x: ((cell.x + CELL_MIDDLE) * box.width) / FAILING_SIDE,
      y: ((cell.y + CELL_MIDDLE) * box.height) / FAILING_SIDE,
    },
  });
  await expect(page.getByTestId("inspector-readout")).toContainText(
    `Cell ${String(cell.y * FAILING_SIDE + cell.x)} at (${String(cell.x)}, ${String(cell.y)})`,
  );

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
  await expect(page.getByText(/The model (?:stopped|did not start)/u)).toHaveCount(0);
});

test("names the cell a tick failed at before the rule reached the one picked, picks it on request, and keeps the rule", async ({
  page,
}) => {
  await page.goto(
    `/${await codeLink("typescript", { source: failingModel("rule"), tick: FAILS_AFTER })}`,
  );
  const section = await pickCell(page, { x: 1, y: 1 });
  await section.getByLabel("Rule").selectOption({ label: "graze" });
  const trace = section.getByRole("button", { name: "Trace the next tick" });
  // The button's words are whole, and the button inside its section, in the narrowest side panel, also with the letters spaced as WCAG 2.2 SC 1.4.12 has them, which is as wide as a wider face draws them.
  const divider = page.getByRole("separator", { name: "Resize the side panel" });
  await divider.focus();
  await divider.press("Home");
  await expect(divider).toHaveAttribute("aria-valuenow", String(ACTIVITY_WIDTH + SIDE_WIDTH.min));
  await expect
    .poll(async () =>
      page.evaluate<number>(`(() => {
        const section = document.querySelector('[aria-label="Trace a rule"]');
        const button = [...section.querySelectorAll("button")].find((each) => each.textContent.trim() === "Trace the next tick");
        button.style.letterSpacing = "0.12em";
        const label = button.querySelector(".mantine-Button-label");
        const past = button.getBoundingClientRect().right - section.getBoundingClientRect().right;
        return Math.max(label.scrollWidth - label.clientWidth, past);
      })()`),
    )
    .toBeLessThanOrEqual(0);
  await trace.click();
  const failure = section.getByRole("alert");
  await expect(failure).toHaveText(
    "The tick failed at cell 0, before the rule reached this cell: pick needs a non-empty list",
  );
  await section.getByRole("button", { name: "Pick cell 0" }).click();
  await expect(page.getByTestId("inspector-readout")).toContainText("Cell 0 at (0, 0)");
  // What was traced at the last cell is not of this one, and the rule is.
  await expect(failure).toHaveCount(0);
  await expect(section.getByRole("listbox")).toHaveCount(0);
  await expect(section.getByLabel("Rule").locator("option:checked")).toHaveText("graze");
  await trace.click();
  await expect(failure).toHaveText("The tick failed: pick needs a non-empty list");

  // A step's value is on a line under its words, so neither squeezes the other.
  const step = section.getByRole("listbox").getByRole("option").nth(2);
  const [words, value] = await Promise.all([
    step.locator("span").boundingBox(),
    step.locator("b").boundingBox(),
  ]);
  expect(value?.y ?? 0).toBeGreaterThanOrEqual((words?.y ?? 0) + (words?.height ?? 0) - 1);

  // The steps go as soon as they are not of the rule chosen.
  await section.getByLabel("Rule").selectOption({ label: "grow" });
  await expect(section.getByRole("listbox")).toHaveCount(0);
});

test("calls a trace's steps what the view the source is read in shows for them", async ({
  page,
}) => {
  await page.setViewportSize(WIDE);
  await page.goto(
    `/${await codeLink("typescript", { source: failingModel("rule"), tick: FAILS_AFTER })}`,
  );
  const section = await pickCell(page);
  await section.getByLabel("Rule").selectOption({ label: "graze" });
  await section.getByRole("button", { name: "Trace the next tick" }).click();
  const first = section.getByRole("listbox").getByRole("option").first();
  await showOnly(page, "TypeScript");
  await expect(first).toHaveText(`if (${CONDITION}) {`);
  await showOnly(page, "Python");
  await expect(first).toHaveText(`if ${CONDITION}.0:`);
  await showOnly(page, "Blocks");
  await expect(first).not.toContainText(/[{}:]/u);
  await expect(first).toContainText("tick");
});
