import { describe, expect, it } from "vitest";
import { listModels } from "@mearman/motes-wasm";
import {
  PYTHON_RUN_MARGIN,
  PYTHON_START_MS,
  pythonBudgetMs,
  pythonWork,
} from "../e2e/support/python-budget.ts";
import { readBaselines } from "./support/baselines.ts";
import { budgetFor } from "./support/test-budget.ts";

/** The slowest observed Python run of the heaviest model, in milliseconds (`e2e/support/python-budget.ts`). */
const SLOWEST_OBSERVED_MS = 156_000;
/** Two amounts of work, the second larger, for the budget's growth. */
const LIGHT_WORK = 1_000_000;
const HEAVY_WORK = 2_000_000;
const BASELINES = readBaselines();
/** What reading one registered model's baseline and work measure costs on an idle host in milliseconds, taken as the slowest of repeated runs there. */
const MS_PER_MODEL = 8;
/** The time a test that visits every registered model may take. */
const MODELS_BUDGET_MS = budgetFor(listModels().length, MS_PER_MODEL);

describe("the in-browser Python budget of the every-model check", () => {
  it(
    "is defined from a positive work measure for every registered model",
    { timeout: MODELS_BUDGET_MS },
    () => {
      for (const { id } of listModels()) {
        const baseline = BASELINES[id];
        expect(baseline, `models.json has no baseline of ${id}`).toBeDefined();
        if (baseline === undefined) {
          continue;
        }
        const work = pythonWork(id, baseline);
        expect(Number.isFinite(work), id).toBe(true);
        expect(work, id).toBeGreaterThanOrEqual(0);
        expect(pythonBudgetMs(work), id).toBeGreaterThanOrEqual(PYTHON_START_MS);
      }
    },
  );

  it(
    "allows the heaviest model the slowest observed run, start included, with the margin",
    { timeout: MODELS_BUDGET_MS },
    () => {
      const works = listModels().map(({ id }) => {
        const baseline = BASELINES[id];
        if (baseline === undefined) {
          throw new Error(`models.json has no baseline of ${id}`);
        }

        return { id, work: pythonWork(id, baseline) };
      });
      // The calibration is of the heaviest model: a model that outgrows it is a case the constants were not measured on.
      const heaviest = works.reduce((most, next) => (next.work > most.work ? next : most));
      expect(heaviest.id).toBe("heavens-river");
      expect(pythonBudgetMs(heaviest.work)).toBeGreaterThanOrEqual(
        PYTHON_RUN_MARGIN * SLOWEST_OBSERVED_MS,
      );
    },
  );

  it("grows with the work, so a larger model is given more", () => {
    expect(pythonBudgetMs(HEAVY_WORK)).toBeGreaterThan(pythonBudgetMs(LIGHT_WORK));
  });
});
