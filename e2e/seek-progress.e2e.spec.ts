import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import { deflateCodec, encodeState, ENGINE_MAJOR_VERSION } from "../src/web/index.ts";
import type { ViewerState } from "../src/web/index.ts";
import { diskTemplates } from "../test/support/documents.ts";

/** Reaching the progress is the first slice of the move to the link's tick; this only guards against a hang. */
const SHOWN_MS = 90_000;
const SEED = 1;
/** A tick no engine reaches within a test, so the move is still under way, with its progress shown, whenever the page is read. */
const FAR_TICK = 2_000_000_000;
const VIEW: ViewerState["view"] = {
  axes: [0, 1],
  cells: true,
  fixed: [0, 0],
  hiddenAgents: [],
  layer: 0,
};

test("the progress of a long run to a link's tick is laid over the stage, which keeps its box whether it shows or not, and its button stops the run", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => {
    errors.push(error.message);
  });
  const state: ViewerState = {
    engine: ENGINE_MAJOR_VERSION,
    model: { id: "life", kind: "id" },
    seed: SEED,
    tick: FAR_TICK,
    values: {},
    view: VIEW,
  };
  await page.goto(`/#/run/${await encodeState(state, deflateCodec, diskTemplates)}`);
  const progress = page.getByTestId("seek-progress");
  await expect(progress).toBeVisible({ timeout: SHOWN_MS });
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
