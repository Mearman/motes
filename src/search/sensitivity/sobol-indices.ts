import { createRng } from "../../core/rng.ts";
import { at, mixSeed, SEARCHER_STREAM } from "../internal.ts";
import { mean } from "../replicates.ts";
import { createSobolSequence, SOBOL_MAX_DIMENSIONS } from "../searchers/sobol.ts";

/** Separate streams for the Sobol design's digital shifts and the bootstrap, so neither disturbs the other and neither repeats a search's draws. */
const DESIGN_STREAM_TAG = 0x53425f44;
const BOOTSTRAP_STREAM_TAG = 0x53425f42;
const DESIGN_STREAM = SEARCHER_STREAM ^ DESIGN_STREAM_TAG;
const BOOTSTRAP_STREAM = SEARCHER_STREAM ^ BOOTSTRAP_STREAM_TAG;
/** The tails left outside the 95% bootstrap interval. */
const LOWER_QUANTILE = 0.025;
const UPPER_QUANTILE = 0.975;
/** The bootstrap resamples drawn when `resamples` is not given. */
export const DEFAULT_RESAMPLES = 200;

/** What shapes a Sobol sensitivity analysis. */
export interface SobolIndicesOptions {
  /** The number of parameters; at most half of {@link SOBOL_MAX_DIMENSIONS}, since the two sample matrices come from one sequence of twice the dimension. */
  readonly dimension: number;
  /** The rows N of each sample matrix, at least 2. The model is evaluated `N * (dimension + 2)` times; a power of two keeps the Sobol sequence balanced. */
  readonly samples: number;
  readonly seed: number;
  /** The bootstrap resamples behind the confidence intervals, at least 2. Defaults to {@link DEFAULT_RESAMPLES}. */
  readonly resamples?: number;
}

/** The sample matrices of the Saltelli scheme: A and B are independent samples of the unit cube and AB[i] is A with its column i taken from B. */
export interface SobolDesign {
  readonly a: readonly (readonly number[])[];
  readonly b: readonly (readonly number[])[];
  readonly ab: readonly (readonly (readonly number[])[])[];
}

/** The model outputs at the rows of a {@link SobolDesign}. */
export interface SobolOutputs {
  readonly a: readonly number[];
  readonly b: readonly number[];
  /** `ab[i][j]` is the output at row j of `design.ab[i]`. */
  readonly ab: readonly (readonly number[])[];
}

/** An index with its 95% bootstrap percentile interval. */
export interface IndexEstimate {
  readonly value: number;
  readonly interval: readonly [number, number];
}

/** The variance-based indices of every parameter. */
export interface SobolIndices {
  /** The share of the output variance that the parameter alone explains. */
  readonly firstOrder: readonly IndexEstimate[];
  /** The share of the output variance that involves the parameter, alone or in interaction. */
  readonly total: readonly IndexEstimate[];
  /** The variance of the output over the A and B samples together. */
  readonly variance: number;
}

function checkOptions(options: SobolIndicesOptions): void {
  if (
    !Number.isInteger(options.dimension) ||
    options.dimension < 1 ||
    2 * options.dimension > SOBOL_MAX_DIMENSIONS
  ) {
    throw new RangeError(
      `the dimension must be an integer in [1, ${String(SOBOL_MAX_DIMENSIONS / 2)}]`,
    );
  }
  if (!Number.isInteger(options.samples) || options.samples < 2) {
    throw new RangeError("at least two samples are needed");
  }
  if (
    options.resamples !== undefined &&
    (!Number.isInteger(options.resamples) || options.resamples < 2)
  ) {
    throw new RangeError("at least two bootstrap resamples are needed");
  }
}

/**
 * Builds the sample matrices of the Saltelli scheme from a scrambled Sobol sequence of twice the dimension: the first half of each point is a row of A and the second half the matching row of B.
 * @param options - The dimension, number of rows and seed.
 * @returns A, B and the matrices AB_i.
 * @throws RangeError when an option is out of range.
 */
export function sobolDesign(options: SobolIndicesOptions): SobolDesign {
  checkOptions(options);
  const rng = createRng(mixSeed(options.seed, DESIGN_STREAM));
  const width = 2 * options.dimension;
  const sequence = createSobolSequence(width, {
    shifts: Array.from({ length: width }, () => rng.nextU32()),
  });
  const rows = Array.from({ length: options.samples }, () => sequence.next());
  const a = rows.map((row) => row.slice(0, options.dimension));
  const b = rows.map((row) => row.slice(options.dimension));
  const ab = Array.from({ length: options.dimension }, (_, i) =>
    a.map((row, j) => row.map((value, k) => (k === i ? at(at(b, j), k) : value))),
  );

  return { a, b, ab };
}

/** The point estimates of the first-order and total indices over the rows `rows` (which may repeat, for a bootstrap resample). */
function estimate(
  outputs: SobolOutputs,
  rows: readonly number[],
): { first: number[]; total: number[]; variance: number } {
  const fa = rows.map((row) => at(outputs.a, row));
  const fb = rows.map((row) => at(outputs.b, row));
  const centre = mean([...fa, ...fb]);
  const variance = mean([...fa, ...fb].map((value) => (value - centre) * (value - centre)));
  const first = outputs.ab.map(
    (column) => mean(rows.map((row, k) => at(fb, k) * (at(column, row) - at(fa, k)))) / variance,
  );
  const total = outputs.ab.map(
    (column) =>
      mean(rows.map((row, k) => (at(fa, k) - at(column, row)) * (at(fa, k) - at(column, row)))) /
      (2 * variance),
  );

  return { first, total, variance };
}

/** The q-quantile of sorted values by linear interpolation between neighbours. */
function quantile(sorted: readonly number[], q: number): number {
  const position = q * (sorted.length - 1);
  const lower = Math.floor(position);
  const upper = Math.ceil(position);

  return at(sorted, lower) + (position - lower) * (at(sorted, upper) - at(sorted, lower));
}

/**
 * Estimates the first-order and total-effect Sobol indices from the outputs at a design, with bootstrap confidence intervals. The first-order index is the Saltelli (2010) estimator mean(f(B) (f(AB_i) - f(A))) / Var and the total-effect index is the Jansen estimator mean((f(A) - f(AB_i))^2) / (2 Var), where Var is the variance of the outputs over A and B together. The bootstrap redraws the N rows with replacement (using the seeded generator) and recomputes both from the outputs already in hand, so it costs no further evaluations; the interval is the 2.5% to 97.5% percentile range of the resampled indices.
 * @param options - The options the design was built with.
 * @param outputs - The model outputs at the design's rows.
 * @returns One estimate per parameter for each kind of index, and the output variance.
 * @throws RangeError when an option is out of range, the outputs do not match the options or the output variance is zero.
 */
export function sobolIndices(options: SobolIndicesOptions, outputs: SobolOutputs): SobolIndices {
  checkOptions(options);
  if (
    outputs.a.length !== options.samples ||
    outputs.b.length !== options.samples ||
    outputs.ab.length !== options.dimension ||
    outputs.ab.some((column) => column.length !== options.samples)
  ) {
    throw new RangeError("the outputs must match the dimension and the number of samples");
  }
  const all = Array.from({ length: options.samples }, (_, row) => row);
  const full = estimate(outputs, all);
  if (!(full.variance > 0)) {
    throw new RangeError("the output has no variance, so its sensitivity is undefined");
  }
  const rng = createRng(mixSeed(options.seed, BOOTSTRAP_STREAM));
  const resampled = Array.from({ length: options.resamples ?? DEFAULT_RESAMPLES }, () =>
    estimate(
      outputs,
      all.map(() => rng.nextInt(options.samples)),
    ),
  );
  const bound = (kind: "first" | "total", i: number): readonly [number, number] => {
    const sorted = resampled.map((draw) => at(draw[kind], i)).toSorted((x, y) => x - y);

    return [quantile(sorted, LOWER_QUANTILE), quantile(sorted, UPPER_QUANTILE)];
  };

  return {
    firstOrder: full.first.map((value, i) => ({ value, interval: bound("first", i) })),
    total: full.total.map((value, i) => ({ value, interval: bound("total", i) })),
    variance: full.variance,
  };
}

/**
 * Sobol first-order and total-effect indices of a model on the unit cube, `samples * (dimension + 2)` evaluations in all.
 * @param options - The dimension, number of rows, seed and bootstrap resamples.
 * @param evaluate - The model: a finite number for a point of the unit cube.
 * @returns The indices with bootstrap intervals.
 * @throws RangeError when an option is out of range or the model's output is constant.
 */
export function sobol(
  options: SobolIndicesOptions,
  evaluate: (unitPoint: readonly number[]) => number,
): SobolIndices {
  const design = sobolDesign(options);

  return sobolIndices(options, {
    a: design.a.map((row) => evaluate(row)),
    b: design.b.map((row) => evaluate(row)),
    ab: design.ab.map((matrix) => matrix.map((row) => evaluate(row))),
  });
}
