import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { AnalysisOutcome } from "@mearman/motes-wasm";
import { SensitivityCharts } from "../src/experiments/components/sensitivity-charts.tsx";
import { themed } from "./themed.ts";

/** Indices whose intervals reach past their bars, as a bootstrap over few samples gives, with a value below zero, which sampling noise can give a parameter that does nothing. */
const INDICES = [
  { high: 0.7, low: 0.2, value: 0.4621 },
  { high: 0.1549, low: 0.1, value: 0.1549 },
  { high: 0.05, low: -0.1, value: -0.0213 },
] as const;
const OUTCOME: AnalysisOutcome = {
  method: "sobol",
  parameters: Object.fromEntries(
    INDICES.map(({ high, low, value }) => {
      const estimate = { interval: [low, high] as const, value };

      return [`p${String(value)}`, { firstOrder: estimate, total: estimate }];
    }),
  ),
  variance: 1,
};
/** An interval's line, the only horizontal line in a bar chart: its ends across and its height. */
const WHISKER = /<line[^>]* x1="([^"]+)" x2="([^"]+)" y1="([^"]+)" y2="\3"/gu;
/** A text in the drawing: where it starts and what it says. */
const TEXT = /<text[^>]* x="([^"]+)"[^>]*>([^<]*)<\/text>/gu;

describe("the charts of a sensitivity analysis", () => {
  it("writes each value clear of its bar's interval", () => {
    const markup = renderToStaticMarkup(
      themed(createElement(SensitivityCharts, { outcome: OUTCOME })),
    );
    const ends = [...markup.matchAll(WHISKER)].map(([, , end]) => Number(end));
    const texts = [...markup.matchAll(TEXT)];
    const starts = INDICES.map((index) =>
      texts.filter(([, , text]) => text === String(index.value)).map(([, start]) => Number(start)),
    );
    // One chart of first-order indices and one of total effects, each with every parameter.
    expect(ends).toHaveLength(INDICES.length * 2);
    ends.forEach((end, at) => {
      const start = starts[at % INDICES.length]?.[Math.floor(at / INDICES.length)];
      expect(start).toBeGreaterThan(end);
    });
  });
});
