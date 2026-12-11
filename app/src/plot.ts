/** One line of a plot: a metric's name and the points of its path in the plot's pixel box. */
export interface PlotLine {
  readonly name: string;
  readonly points: string;
  /** The smallest and largest value the line was scaled between. */
  readonly low: number;
  readonly high: number;
}

/** The size of a plot in pixels. */
export interface PlotBox {
  readonly width: number;
  readonly height: number;
}

/**
 * Scales each metric to the box on its own, so a count in thousands and a ratio below one are both readable, and turns it into the `points` attribute of an SVG polyline.
 * @param ticks - The sampled ticks, ascending.
 * @param series - Each metric at those ticks.
 * @param box - The size of the box in pixels.
 * @returns One line per metric, in the order of `series`. A metric that never changes is drawn through the middle.
 */
export function plotLines(
  ticks: ArrayLike<number>,
  series: Readonly<Record<string, ArrayLike<number>>>,
  box: PlotBox,
): PlotLine[] {
  const first = ticks[0] ?? 0;
  const span = Math.max(1, (ticks[ticks.length - 1] ?? 0) - first);

  return Object.entries(series).map(([name, values]) => {
    const finite = Array.from(values).filter((value) => Number.isFinite(value));
    const low = Math.min(...finite);
    const high = Math.max(...finite);
    const range = high - low;
    const points = Array.from(values)
      .map((value, index) => {
        const x = (((ticks[index] ?? 0) - first) / span) * box.width;
        const y = range === 0 ? box.height / 2 : box.height - ((value - low) / range) * box.height;

        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(" ");

    return { high, low, name, points };
  });
}
