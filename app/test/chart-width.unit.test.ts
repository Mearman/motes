import { describe, expect, it } from "vitest";
import {
  drawnWidth,
  LEAST_WIDTH,
  RIGHT,
  standardPlot,
} from "../src/experiments/components/chart-layout.ts";

const UNMEASURED = 0;
const ONE_PIXEL = 1;
const ROOMY = LEAST_WIDTH * LEAST_WIDTH;
/** Widths a card is measured at as a window is resized: nothing, less than the labels need, just short of what they need, exactly that, a little over it, and far more. */
const MEASURED = [
  UNMEASURED,
  ONE_PIXEL,
  LEAST_WIDTH - ONE_PIXEL,
  LEAST_WIDTH,
  LEAST_WIDTH + ONE_PIXEL,
  ROOMY,
] as const;

describe("the width a chart is drawn at", () => {
  it.each(MEASURED)("leaves a plot of room whatever the card is measured at: %d", (measured) => {
    const { left, right } = standardPlot(drawnWidth(measured));
    expect(right - left).toBeGreaterThan(RIGHT);
  });

  it("is the card's own where the card has room", () => {
    expect(drawnWidth(ROOMY)).toBe(ROOMY);
  });
});
