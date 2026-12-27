import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  E2E,
  MS_PER_SOURCE,
  MS_TO_LOAD_TYPES,
  e2eSources,
  markedLines,
} from "./support/playwright-modifiers.ts";
import { budgetFor } from "./support/test-budget.ts";
import { workerEvaluations } from "./support/worker-evaluations.ts";

describe("the browser checks' reads of a worker", () => {
  it(
    "are recognised in every form that runs a script in the worker",
    { timeout: budgetFor(1, MS_TO_LOAD_TYPES) },
    () => {
      const text = readFileSync(
        join(import.meta.dirname, "fixtures", "e2e-worker-evaluations", "forms.ts.txt"),
        "utf8",
      );
      const found = workerEvaluations([{ path: join(E2E, "fixture-forms.e2e.spec.ts"), text }]);
      expect(found.map((place) => place.line)).toEqual(markedLines(text, "flagged"));
    },
  );

  it(
    "never run a script in the worker, which crashes the page in Playwright's Firefox when the worker is busy in a task",
    { timeout: budgetFor(e2eSources().length, MS_PER_SOURCE) },
    () => {
      // No check can know that a worker is idle at the moment it evaluates, so none evaluates in one: the worker posts what it has to say to the page, and the page is read.
      expect(
        workerEvaluations(e2eSources()).map((place) => `${place.path}:${String(place.line)}`),
      ).toEqual([]);
    },
  );
});
