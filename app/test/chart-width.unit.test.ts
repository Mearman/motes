import { describe, expect, it } from "vitest";
import { drawnWidth, RIGHT, standardPlot } from "../src/experiments/components/chart-layout.ts";

/** Widths a card is measured at as a window is resized, from nothing to a wide desktop's. */
const WIDEST = 2000;

describe("the width a chart is drawn at", () => {
  it("never leaves a plot of no or negative width, however narrow its card is measured", () => {
    for (let measured = 0; measured <= WIDEST; measured++) {
      const { left, right } = standardPlot(drawnWidth(measured));
      expect(right - left, `measured ${String(measured)}`).toBeGreaterThan(RIGHT);
    }
  });

  it("is the card's own where the card has room", () => {
    expect(drawnWidth(WIDEST)).toBe(WIDEST);
  });
});
