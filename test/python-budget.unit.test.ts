import { describe, expect, it } from "vitest";
import { listModels } from "@mearman/motes-wasm";
import {
  BEATS_MARGIN,
  HEAVIEST_OBSERVED_BEATS,
  HEAVIEST_OBSERVED_WORK,
  pythonWork,
  runBeats,
} from "../e2e/support/python-budget.ts";
import { baselineOf, readBaselines } from "./support/baselines.ts";
import { budgetFor } from "./support/test-budget.ts";

/** Two amounts of work, the second larger, for the allowance's growth. */
const LIGHT_WORK = 1_000_000;
const HEAVY_WORK = 2_000_000;
const BASELINES = readBaselines();
/** What reading one registered model's baseline and work measure costs on an idle host in milliseconds, taken as the slowest of repeated runs there. */
const MS_PER_MODEL = 8;
/** The time a test that visits every registered model may take. */
const MODELS_BUDGET_MS = budgetFor(listModels().length, MS_PER_MODEL);

describe("the beats the every-model check allows a run", () => {
  it(
    "are defined from a finite work measure for every registered model",
    { timeout: MODELS_BUDGET_MS },
    () => {
      for (const { id } of listModels()) {
        const work = pythonWork(id, baselineOf(BASELINES, id));
        expect(Number.isFinite(work), id).toBe(true);
        expect(work, id).toBeGreaterThanOrEqual(0);
        expect(runBeats(work), id).toBeGreaterThanOrEqual(runBeats(0));
      }
    },
  );

  it(
    "cover the most the heaviest model was seen to take, with the margin",
    { timeout: MODELS_BUDGET_MS },
    () => {
      const works = listModels().map(({ id }) => ({
        id,
        work: pythonWork(id, baselineOf(BASELINES, id)),
      }));
      // The calibration is of the heaviest model: a model that outgrows it is a case the constants were not measured on.
      const heaviest = works.reduce((most, next) => (next.work > most.work ? next : most));
      expect(heaviest).toEqual({ id: "heavens-river", work: HEAVIEST_OBSERVED_WORK });
      expect(runBeats(heaviest.work)).toBeGreaterThanOrEqual(
        BEATS_MARGIN * HEAVIEST_OBSERVED_BEATS,
      );
    },
  );

  it("grow with the work, so a larger model is given more", () => {
    expect(runBeats(HEAVY_WORK)).toBeGreaterThan(runBeats(LIGHT_WORK));
  });
});
