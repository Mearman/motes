import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import type { Locator, Page } from "@playwright/test";
import { deflateCodec, encodeState, ENGINE_MAJOR_VERSION } from "../src/web/index.ts";
import type { ViewerState } from "../src/web/index.ts";
import { diskTemplates } from "../test/support/documents.ts";

/** Reaching the progress is the first slice of the move to the link's tick; this only guards against a hang. */
const SHOWN_MS = 90_000;
const SEED = 1;
/** A tick no engine reaches within a test, so the move is still under way, with its progress shown, whenever the page is read. */
const FAR_TICK = 2_000_000_000;
/** A tick reached by itself after long enough for the progress to be shown and its button focused. */
const NEAR_TICK = 10_000;
const VIEW: ViewerState["view"] = {
  axes: [0, 1],
  cells: true,
  fixed: [0, 0],
  hiddenAgents: [],
  layer: 0,
};

/**
 * Opens a link to a run of life at a tick, and waits for the progress of the run to it.
 * @param page - The page.
 * @param tick - The link's tick.
 * @returns The progress.
 */
async function openRunTo(page: Page, tick: number): Promise<Locator> {
  const state: ViewerState = {
    engine: ENGINE_MAJOR_VERSION,
    model: { id: "life", kind: "id" },
    seed: SEED,
    tick,
    values: {},
    view: VIEW,
  };
  await page.goto(`/#/run/${await encodeState(state, deflateCodec, diskTemplates)}`);
  const progress = page.getByTestId("seek-progress");
  await expect(progress).toBeVisible({ timeout: SHOWN_MS });

  return progress;
}

test("the progress of a long run to a link's tick is laid over the stage, which keeps its box whether it shows or not, and its button stops the run", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => {
    errors.push(error.message);
  });
  const progress = await openRunTo(page, FAR_TICK);
  await expect(progress).toContainText("reached");
  const body = page.getByTestId("stage-body");
  const shown = await body.boundingBox();
  await progress.getByRole("button", { name: "Stop here" }).click();
  await expect(progress).toBeHidden({ timeout: SHOWN_MS });
  const hidden = await body.boundingBox();
  // A box that moved or shrank when the progress went would be what a resize observer on the stage reports.
  expect(shown).not.toBeNull();
  expect(shown).toEqual(hidden);
  expect(errors).toEqual([]);
});

test("while a link's run to its tick goes on, the page says it is running, at the tick it has reached, and the bar says a whole percentage", async ({
  page,
}) => {
  const progress = await openRunTo(page, FAR_TICK);
  await expect(page.getByTestId("run-said")).toHaveText("Running to tick 2,000,000,000.");
  // Every readout of the tick has left 0, and nothing says the model is still being built.
  await expect(page.getByTestId("metrics")).toContainText(/Tick\s*[1-9]/u);
  await expect(page.getByRole("contentinfo", { name: "Status bar" })).toContainText(
    "Running to tick",
  );
  await expect(page.getByText(/Building/u)).toHaveCount(0);
  // The strip of metrics is a live region, so the tick it shows is kept from what is read while the run reports it at every step.
  await expect(page.getByTestId("metrics").locator('[aria-hidden="true"]')).toHaveText(
    /^[1-9]\d*$/u,
  );
  const bar = progress.getByRole("progressbar");
  await expect(bar).toHaveAttribute("aria-valuenow", /^\d+$/u);
  await expect(bar).toHaveAttribute("aria-valuetext", /^\d+%$/u);
});

test("stopping a run by keyboard says where it stopped and gives the focus to Play", async ({
  page,
}) => {
  const progress = await openRunTo(page, FAR_TICK);
  await progress.getByRole("button", { name: "Stop here" }).press("Enter");
  await expect(progress).toBeHidden({ timeout: SHOWN_MS });
  await expect(page.getByTestId("run-said")).toHaveText(/^Stopped at tick [\d,]+\.$/u);
  await expect(page.getByTestId("metrics").locator('[aria-hidden="true"]')).toHaveCount(0);
  await expect(page.getByRole("button", { exact: true, name: "Play" })).toBeFocused();
});

test("a run that ends while its button has the focus says it got there and gives the focus to Play", async ({
  page,
}) => {
  const progress = await openRunTo(page, NEAR_TICK);
  await progress.getByRole("button", { name: "Stop here" }).focus();
  await expect(progress).toBeHidden({ timeout: SHOWN_MS });
  await expect(page.getByTestId("run-said")).toHaveText("Reached tick 10,000.");
  await expect(page.getByRole("button", { exact: true, name: "Play" })).toBeFocused();
});
