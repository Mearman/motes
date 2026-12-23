import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { EvaluationRecord } from "@mearman/motes-wasm";
import { RunTable } from "../src/experiments/components/results.tsx";
import type { Experiment } from "../src/experiments/experiment.ts";
import { PRESETS } from "../src/experiments/presets.ts";
import { themed } from "./themed.ts";

/** A name a model may give both a parameter and a metric, as the Game of Life does its density. */
const SHARED = "density";
const [PRESET] = PRESETS;
/** A column heading in the markup, whose text is all it holds. */
const HEADING = /<th[^>]*>([^<]*)<\/th>/gu;

/**
 * The text of every column heading of the table of runs.
 * @param experiment - The experiment.
 * @param record - Its one run.
 * @returns The headings, in order.
 */
function headings(experiment: Experiment, record: EvaluationRecord): string[] {
  const markup = renderToStaticMarkup(
    themed(
      createElement(RunTable, {
        experiment,
        links: new Map(),
        records: [record],
        summary: undefined,
      }),
    ),
  );

  return [...markup.matchAll(HEADING)].map(([, heading]) => {
    if (heading === undefined) {
      throw new Error("a heading has no text");
    }

    return heading;
  });
}

describe("the table of an experiment's runs", () => {
  if (PRESET === undefined) {
    throw new Error("no presets");
  }
  const record: EvaluationRecord = {
    candidate: { id: 0, values: { [SHARED]: 0.4, size: 8 } },
    metrics: { [SHARED]: 0.1, alive: 6 },
    replicate: 0,
    seed: 1,
  };
  const ranges = { [SHARED]: { max: 0.6, min: 0.1 }, size: { max: 9, min: 7 } };

  it.each([SHARED, "alive"])(
    "tells a chosen parameter from the metric that shares its name, searching for %s",
    (objective) => {
      const found = headings(
        { ...PRESET.experiment, objectives: [{ direction: "maximise", name: objective }], ranges },
        record,
      );
      expect(new Set(found).size).toBe(found.length);
      expect(found.filter((heading) => heading.includes(SHARED))).toEqual([
        "density (chosen)",
        objective === SHARED ? "density (measured) *" : "density (measured)",
      ]);
      // A name only one of them has is left as it is.
      expect(found).toContain("size");
    },
  );
});
