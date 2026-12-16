import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import type { Page } from "@playwright/test";
import { createModelWorld } from "@mearman/motes-wasm";
import { fnv1a64 } from "../src/web/index.ts";
import { addLineAfter, showOnly, viewFrame } from "./support/views.ts";

/** Opening the model page and rebuilding the world on a loaded machine; this only guards against a hang. */
const OPEN_MS = 60_000;
/** The jump of the page's clock that takes it past the watchdog's wait, which the page's unit tests hold to its derivation: far beyond it, so the check does not depend on the constant's value. */
const PAST_THE_WATCHDOG_MS = 3_600_000;
/** How long one try at running a tick waits for the page to say the model stopped, before the tick is asked for again. */
const TRY_MS = 5000;
/** A window wide enough for the editor beside the world. */
const WIDE = { height: 1080, width: 1920 };
/** The most octaves the engine takes, a whole number of 32 bits: the document format bounds loops and nesting but not the octaves of noise, which the engine computes in one native call that no count of steps covers. */
const MOST_OCTAVES = 4_294_967_295;
/** How many times the metric asks for them: more than a fast engine computes before the watchdog's wait is over. */
const NOISE_CALLS = 16;
/** The loop counts of a nest whose product is the most the validator allows: no tick finishes it within the work budget. */
const LOOP_SIDE = 4096;
/** The line of the printed program that imports the model API, up to where more names are added to it. */
const IMPORT_LINE = 'import { chance, count, model, total, u8 } from "@mearman/motes-wasm/model";';
/** The last name that line imports, after which more are added. */
const LAST_IMPORT = "u8";

/**
 * The digest of the registered Game of Life's world at tick 0 for a seed, which the stage shows until the document is edited.
 * @param seed - The seed.
 * @returns The digest.
 */
function registeredDigest(seed: number): string {
  using world = createModelWorld("life", {}, seed);

  return fnv1a64(world.serialise());
}

/**
 * Opens the Game of Life and edits its printed TypeScript as a person editing a link's model would, with insertions at a caret only.
 * @param page - The page.
 * @param names - Names to import from the model API.
 * @param line - A line of code to add below the line that holds `after`.
 * @param after - Text found on exactly one line of the program.
 */
async function editProgram(page: Page, names: string, line: string, after: string): Promise<void> {
  await page.setViewportSize(WIDE);
  await page.goto("/#/model/life");
  await expect(page.getByRole("status", { name: "Snapshot digest" })).toHaveText(
    registeredDigest(1),
    { timeout: OPEN_MS },
  );
  await showOnly(page, "TypeScript");
  const editor = viewFrame(page, "TypeScript");
  // The last imported name is selected by a double click, and the caret goes to its end.
  await editor
    .locator(".cm-line")
    .filter({ hasText: IMPORT_LINE })
    .getByText(LAST_IMPORT, { exact: true })
    .dblclick();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.insertText(names);
  await addLineAfter(page, "TypeScript", after, line);
}

test("a tick past the work budget stops the model with the budget's message, and the next model runs", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => {
    errors.push(error.message);
  });
  // A nest of loops the validator accepts, in every visit of the rule: the tick passes its budget of steps long before it ends.
  await editProgram(
    page,
    ", range",
    `for (const outer of range(${String(LOOP_SIDE)})) { for (const inner of range(${String(LOOP_SIDE)})) { } }`,
    'life.rule("life"',
  );
  // The rebuild after the edit is not signalled by the digest, which the nest leaves as it was, so the tick is asked for until the page says the model stopped.
  const step = page.getByRole("button", { name: "Step" });
  const stopped = page.getByRole("alert");
  await expect(async () => {
    await step.click();
    await expect(stopped).toContainText("a tick ran past its work budget of", {
      timeout: TRY_MS,
    });
  }).toPass({ timeout: OPEN_MS });
  // Undoing the edit builds the registered model's world again.
  await viewFrame(page, "TypeScript").getByRole("textbox", { name: "TypeScript" }).click();
  await page.keyboard.press("ControlOrMeta+z");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.getByRole("status", { name: "Snapshot digest" })).toHaveText(
    registeredDigest(1),
    { timeout: OPEN_MS },
  );
  expect(errors).toEqual([]);
});

test("a model that does not finish a tick is stopped by the page, which says so and runs the next model", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => {
    errors.push(error.message);
  });
  // A metric asks for the most octaves of noise the engine takes, several times over: each call is one native call that no budget of steps counts, and the sum of them is more than any engine finishes, so only the page can stop it.
  const noise = Array.from(
    { length: NOISE_CALLS },
    () => `fractalNoise(seed(), [0, 0], ${String(MOST_OCTAVES)})`,
  ).join(" + ");
  // The page's clock is the test's, so the watchdog's wait passes by jumping the clock and not by waiting for it.
  await page.clock.install();
  await editProgram(
    page,
    ", fractalNoise, seed",
    `life.metric("noise", () => ${noise});`,
    'life.metric("density"',
  );
  // The watchdog is armed when the page sends the build, which the page does not signal, so the clock is jumped until the page says the runner was ended.
  const stopped = page.getByRole("alert");
  await expect(async () => {
    await page.clock.fastForward(PAST_THE_WATCHDOG_MS);
    await expect(stopped).toContainText("The model did not finish a tick", { timeout: TRY_MS });
  }).toPass({ timeout: OPEN_MS });
  // The runner was ended and another started: undoing the edits builds the registered model's world again.
  await viewFrame(page, "TypeScript").getByRole("textbox", { name: "TypeScript" }).click();
  await page.keyboard.press("ControlOrMeta+z");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.getByRole("status", { name: "Snapshot digest" })).toHaveText(
    registeredDigest(1),
    { timeout: OPEN_MS },
  );
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect(errors).toEqual([]);
});
