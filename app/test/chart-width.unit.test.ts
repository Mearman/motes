import { describe, expect, it } from "vitest";
import { drawnWidth, RIGHT, standardPlot } from "../src/experiments/components/chart-layout.ts";

/** Widths a card is measured at as a window is resized: nothing, less than the labels need, just about what they need, and a desktop's. */
const MEASURED = [0, 1, 80, 159, 160, 161, 640, 2000] as const;

describe("the width a chart is drawn at", () => {
  it.each(MEASURED)("leaves a plot of room whatever the card is measured at: %d", (measured) => {
    const { left, right } = standardPlot(drawnWidth(measured));
    expect(right - left).toBeGreaterThan(RIGHT);
  });

  it("is the card's own where the card has room", () => {
    expect(drawnWidth(2000)).toBe(2000);
  });
});
