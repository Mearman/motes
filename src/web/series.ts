/**
 * Metrics over time, ready to plot: the ticks sampled and, for each metric, its value at each of them.
 */
export interface MetricSeries {
  /** The sampled ticks, ascending, always including the first and the last. */
  readonly ticks: Float64Array;
  /** The value of each metric at each sampled tick, by metric name. */
  readonly series: Readonly<Record<string, Float64Array>>;
}

/**
 * Samples a metrics history evenly, at most `maxPoints` of it, so a long run costs a fixed amount to draw.
 * @param history - The metrics at tick 0, 1, 2 and so on.
 * @param maxPoints - The most ticks to keep. At least 2.
 * @returns The sampled series. The first and last ticks are always kept.
 * @throws RangeError when `maxPoints` is less than 2.
 */
export function sampleHistory(
  history: readonly Readonly<Record<string, number>>[],
  maxPoints: number,
): MetricSeries {
  if (!Number.isInteger(maxPoints) || maxPoints < 2) {
    throw new RangeError("a series needs room for at least two points");
  }
  const last = history.length - 1;
  const count = Math.min(history.length, maxPoints);
  const ticks = Float64Array.from({ length: count }, (_, index) =>
    count === 1 ? 0 : Math.round((index * last) / (count - 1)),
  );
  const names = Object.keys(history[0] ?? {});
  const series: Record<string, Float64Array> = {};
  for (const name of names) {
    series[name] = Float64Array.from(ticks, (tick) => history[tick]?.[name] ?? Number.NaN);
  }

  return { series, ticks };
}
