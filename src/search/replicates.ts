import { at, mixSeed, REPLICATE_STREAM } from "./internal.ts";
import { T_QUANTILES_975 } from "./tables.ts";

/** The 0.975 quantile of the standard normal distribution, used beyond the table. */
const NORMAL_QUANTILE_975 = 1.96;

/** The mean and spread of replicate measurements of one quantity. */
export interface Summary {
  readonly count: number;
  readonly mean: number;
  /** The unbiased sample variance. */
  readonly variance: number;
  readonly standardError: number;
  /** The 95% confidence interval of the mean: Student's t up to 30 degrees of freedom, the normal quantile beyond. */
  readonly interval: readonly [number, number];
}

/**
 * The seed of one replicate. It depends on the search seed and the replicate index only, never on the candidate, so every candidate meets the same random numbers (common random numbers) and paired comparisons cancel the noise they share.
 * @param searchSeed - The seed of the search.
 * @param replicateIndex - Zero for the first replicate.
 * @returns An unsigned 32-bit seed.
 */
export function replicateSeed(searchSeed: number, replicateIndex: number): number {
  return mixSeed(mixSeed(searchSeed, REPLICATE_STREAM), replicateIndex);
}

/**
 * The arithmetic mean.
 * @param samples - At least one sample.
 * @returns The mean.
 * @throws RangeError when there are no samples.
 */
export function mean(samples: readonly number[]): number {
  if (samples.length === 0) {
    throw new RangeError("the mean of no samples is undefined");
  }
  let sum = 0;
  for (const sample of samples) {
    sum += sample;
  }

  return sum / samples.length;
}

/**
 * Summarises replicate measurements.
 * @param samples - At least two finite samples.
 * @returns The count, mean, sample variance, standard error and 95% confidence interval.
 * @throws RangeError when there are fewer than two samples or any is not finite.
 */
export function summarise(samples: readonly number[]): Summary {
  if (samples.length < 2) {
    throw new RangeError("a summary needs at least two samples");
  }
  if (samples.some((sample) => !Number.isFinite(sample))) {
    throw new RangeError("samples must be finite");
  }
  const count = samples.length;
  const centre = mean(samples);
  let squares = 0;
  for (const sample of samples) {
    squares += (sample - centre) * (sample - centre);
  }
  const variance = squares / (count - 1);
  const standardError = Math.sqrt(variance / count);
  const degrees = count - 1;
  const quantile =
    degrees <= T_QUANTILES_975.length ? at(T_QUANTILES_975, degrees - 1) : NORMAL_QUANTILE_975;
  const halfWidth = quantile * standardError;

  return {
    count,
    mean: centre,
    variance,
    standardError,
    interval: [centre - halfWidth, centre + halfWidth],
  };
}
