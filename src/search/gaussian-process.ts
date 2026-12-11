import { exp, log, powInt } from "../core/math.ts";
import { at } from "./internal.ts";
import {
  choleskyWithJitter,
  dot,
  logDeterminant,
  solveCholesky,
  solveLower,
} from "./linear-algebra.ts";
import type { Matrix } from "./linear-algebra.ts";

/** Twice the smoothness of the Matern 5/2 kernel k(r) = (1 + sqrt(2 nu) r + 2 nu r^2 / 3) exp(-sqrt(2 nu) r) with nu = 5/2, for the scaled distance r. */
const MATERN_TWICE_NU = 5;
/** The denominator of the quadratic term of the Matern 5/2 kernel. */
const MATERN_QUADRATIC_DENOMINATOR = 3;
const MATERN_RADIUS_FACTOR = Math.sqrt(MATERN_TWICE_NU);
const MATERN_QUADRATIC_FACTOR = MATERN_TWICE_NU / MATERN_QUADRATIC_DENOMINATOR;
const TWO_PI = 2 * Math.PI;
const SQRT_TWO_PI = Math.sqrt(TWO_PI);
const SQRT_TWO = Math.sqrt(2);
/** Below this argument (of erf, after scaling by the square root of two) the Taylor series is used; above it the continued fraction of erfc. */
const ERF_SERIES_LIMIT = 2;
/** The terms of the erf Taylor series; at the limit above the terms have decayed far below rounding well before this many. */
const ERF_SERIES_TERMS = 60;
/** The depth of the continued fraction of erfc, which converges fast for arguments beyond the series limit. */
const ERFC_FRACTION_DEPTH = 60;
const TWO_OVER_SQRT_PI = 2 / Math.sqrt(Math.PI);
const SQRT_PI = Math.sqrt(Math.PI);

/** The bounds, in the units of the standardised targets, that keep the hyperparameter search in a numerically sane region. */
const LENGTH_SCALE_MIN = 0.02;
const LENGTH_SCALE_MAX = 10;
const SIGNAL_VARIANCE_MIN = 0.01;
const SIGNAL_VARIANCE_MAX = 100;
const NOISE_VARIANCE_MIN = 1e-8;
/** The smallest and largest value of each hyperparameter, as [min, max]. */
export const HYPERPARAMETER_BOUNDS: Readonly<
  Record<"lengthScale" | "signalVariance" | "noiseVariance", readonly [number, number]>
> = {
  lengthScale: [LENGTH_SCALE_MIN, LENGTH_SCALE_MAX],
  signalVariance: [SIGNAL_VARIANCE_MIN, SIGNAL_VARIANCE_MAX],
  noiseVariance: [NOISE_VARIANCE_MIN, 1],
};
/** The steps of the coordinate search, in natural-log units of the hyperparameter, from coarse to fine. */
const COORDINATE_COARSE_STEP = 2;
/** How many step sizes the coordinate search uses, each half the last. */
const COORDINATE_LEVELS = 5;
const COORDINATE_STEPS = Array.from(
  { length: COORDINATE_LEVELS },
  (_, level) => COORDINATE_COARSE_STEP / powInt(2, level),
);
/** At each step size the sweeps repeat while any hyperparameter improved, at most this many times, so a hyperparameter can travel far from the start. */
const MAX_SWEEPS_PER_STEP = 12;
/** The common length scales tried, with unit signal variance and a small noise variance, to choose the start of the coordinate search when there is no earlier fit. */
const SHORT_LENGTH_SCALE = 0.1;
const MEDIUM_LENGTH_SCALE = 0.3;
const LONG_LENGTH_SCALE = 3;
const START_LENGTH_SCALES = [SHORT_LENGTH_SCALE, MEDIUM_LENGTH_SCALE, 1, LONG_LENGTH_SCALE];
/** The noise variance of the grid start. */
const START_NOISE_VARIANCE = 1e-4;

/** The hyperparameters of a Gaussian process with an automatic relevance determination Matern 5/2 kernel and independent Gaussian observation noise. */
export interface Hyperparameters {
  /** One length scale per input dimension: the larger, the less the output depends on that input. */
  readonly lengthScales: readonly number[];
  /** The prior variance of the function. */
  readonly signalVariance: number;
  /** The variance of the observation noise, added to the diagonal of the covariance of the observations. */
  readonly noiseVariance: number;
}

/** A Gaussian process posterior fitted to observations. */
export interface GaussianProcess {
  /**
   * The posterior of the latent function at a point.
   * @param point - An input of the training dimension.
   * @returns The posterior mean and the posterior variance of the function, which excludes observation noise and is never negative.
   */
  predict: (point: readonly number[]) => { readonly mean: number; readonly variance: number };
  /** The log marginal likelihood of the targets under these hyperparameters. */
  readonly logMarginalLikelihood: number;
  /** The diagonal jitter that was added to factorise the covariance; zero unless rounding cost it definiteness. */
  readonly jitter: number;
}

/**
 * The Matern 5/2 covariance with one length scale per dimension.
 * @param a - An input.
 * @param b - An input of the same length.
 * @param hyperparameters - The kernel's length scales and signal variance.
 * @returns The covariance of the function values at `a` and `b`.
 */
export function matern52(
  a: readonly number[],
  b: readonly number[],
  hyperparameters: Readonly<Pick<Hyperparameters, "lengthScales" | "signalVariance">>,
): number {
  let squares = 0;
  for (const [i, value] of a.entries()) {
    const scaled = (value - at(b, i)) / at(hyperparameters.lengthScales, i);
    squares += scaled * scaled;
  }
  const radius = MATERN_RADIUS_FACTOR * Math.sqrt(squares);

  return (
    hyperparameters.signalVariance * (1 + radius + MATERN_QUADRATIC_FACTOR * squares) * exp(-radius)
  );
}

/**
 * Fits a zero-mean Gaussian process to observations.
 * @param points - The inputs, at least one, all of one length.
 * @param targets - One observed output per input.
 * @param hyperparameters - The kernel and noise, with one length scale per input dimension.
 * @returns The posterior.
 * @throws RangeError when the inputs and targets disagree in number or the covariance is not positive definite even with jitter.
 */
export function fitGaussianProcess(
  points: readonly (readonly number[])[],
  targets: readonly number[],
  hyperparameters: Hyperparameters,
): GaussianProcess {
  if (points.length === 0 || points.length !== targets.length) {
    throw new RangeError("a Gaussian process needs one target per input and at least one input");
  }
  const covariance: Matrix = points.map((row, i) =>
    points.map(
      (other, j) =>
        matern52(row, other, hyperparameters) + (i === j ? hyperparameters.noiseVariance : 0),
    ),
  );
  const { factor, jitter } = choleskyWithJitter(covariance);
  const weights = solveCholesky(factor, targets);
  const logMarginalLikelihood =
    -(dot(targets, weights) + logDeterminant(factor) + points.length * log(TWO_PI)) / 2;

  return {
    logMarginalLikelihood,
    jitter,
    predict(point: readonly number[]): { mean: number; variance: number } {
      const cross = points.map((row) => matern52(point, row, hyperparameters));
      const reduced = solveLower(factor, cross);

      return {
        mean: dot(cross, weights),
        variance: Math.max(0, hyperparameters.signalVariance - dot(reduced, reduced)),
      };
    },
  };
}

function scoreOf(
  points: readonly (readonly number[])[],
  targets: readonly number[],
  hyperparameters: Hyperparameters,
): number {
  try {
    return fitGaussianProcess(points, targets, hyperparameters).logMarginalLikelihood;
  } catch {
    return Number.NEGATIVE_INFINITY;
  }
}

function clampLog(value: number, bounds: readonly [number, number]): number {
  return Math.min(log(bounds[1]), Math.max(log(bounds[0]), value));
}

/** The hyperparameters as natural logarithms: length scales, then signal variance, then noise variance. */
function toLogs(hyperparameters: Hyperparameters): number[] {
  return [
    ...hyperparameters.lengthScales.map((value) => log(value)),
    log(hyperparameters.signalVariance),
    log(hyperparameters.noiseVariance),
  ];
}

function fromLogs(logs: readonly number[], dimension: number): Hyperparameters {
  return {
    lengthScales: logs.slice(0, dimension).map((value) => exp(value)),
    signalVariance: exp(at(logs, dimension)),
    noiseVariance: exp(at(logs, dimension + 1)),
  };
}

function boundsOf(index: number, dimension: number): readonly [number, number] {
  if (index < dimension) {
    return HYPERPARAMETER_BOUNDS.lengthScale;
  }

  return index === dimension
    ? HYPERPARAMETER_BOUNDS.signalVariance
    : HYPERPARAMETER_BOUNDS.noiseVariance;
}

/** The coordinate search in progress: the log hyperparameters and the log marginal likelihood they score. */
interface CoordinateSearch {
  readonly logs: readonly number[];
  readonly score: number;
}

/**
 * Tries moving one log hyperparameter up and down by a step.
 * @param search - The search so far.
 * @param move - The data, the index of the hyperparameter and the step.
 * @returns The search after the better move when it raises the likelihood, else `search` itself.
 */
function moveCoordinate(
  search: CoordinateSearch,
  move: Readonly<{
    points: readonly (readonly number[])[];
    targets: readonly number[];
    index: number;
    step: number;
  }>,
): CoordinateSearch {
  const dimension = at(move.points, 0).length;
  const original = at(search.logs, move.index);
  let result = search;
  for (const direction of [-1, 1]) {
    const logs = search.logs.map((value, i) =>
      i === move.index
        ? clampLog(original + direction * move.step, boundsOf(move.index, dimension))
        : value,
    );
    const score = scoreOf(move.points, move.targets, fromLogs(logs, dimension));
    if (score > result.score) {
      result = { logs, score };
    }
  }

  return result;
}

/**
 * Chooses hyperparameters by maximising the log marginal likelihood with a deterministic search: with no starting point, the best of a small grid of common length scales is the start; then coordinate search at steps of 2, 1, 0.5, 0.25 and 0.125 natural-log units, each step size sweeping the hyperparameters in order (length scales, signal variance, noise variance), trying every one up and down and keeping the better move when it improves the likelihood, until a sweep improves nothing or twelve sweeps have run, with every hyperparameter held within `HYPERPARAMETER_BOUNDS`. It uses no random numbers.
 * @param points - The inputs, at least two.
 * @param targets - The outputs, standardised to about zero mean and unit variance, one per input.
 * @param start - The hyperparameters of an earlier fit to continue from.
 * @returns The hyperparameters with the highest likelihood found.
 */
export function fitHyperparameters(
  points: readonly (readonly number[])[],
  targets: readonly number[],
  start?: Hyperparameters,
): Hyperparameters {
  const dimension = at(points, 0).length;
  const grid = START_LENGTH_SCALES.map((scale): Hyperparameters => ({
    lengthScales: Array.from({ length: dimension }, () => scale),
    signalVariance: 1,
    noiseVariance: START_NOISE_VARIANCE,
  }));
  let best = start ?? at(grid, 0);
  let bestScore = scoreOf(points, targets, best);
  if (start === undefined) {
    for (const candidate of grid) {
      const score = scoreOf(points, targets, candidate);
      if (score > bestScore) {
        best = candidate;
        bestScore = score;
      }
    }
  }
  let search: CoordinateSearch = { logs: toLogs(best), score: bestScore };
  for (const step of COORDINATE_STEPS) {
    let improved = true;
    for (let sweep = 0; improved && sweep < MAX_SWEEPS_PER_STEP; sweep++) {
      const before = search.score;
      for (const index of search.logs.keys()) {
        search = moveCoordinate(search, { points, targets, index, step });
      }
      improved = search.score > before;
    }
  }

  return fromLogs(search.logs, dimension);
}

/**
 * The standard normal density.
 * @param z - Any number.
 * @returns The density at `z`.
 */
export function normalPdf(z: number): number {
  return exp(-(z * z) / 2) / SQRT_TWO_PI;
}

/** erf(x) for x in [0, ERF_SERIES_LIMIT] by its Taylor series. */
function erfSeries(x: number): number {
  let term = x;
  let sum = x;
  for (let n = 1; n < ERF_SERIES_TERMS; n++) {
    term *= (-x * x) / n;
    sum += term / (2 * n + 1);
  }

  return TWO_OVER_SQRT_PI * sum;
}

/** erfc(x) for x of at least ERF_SERIES_LIMIT by the continued fraction x + (1/2)/(x + 1/(x + (3/2)/(x + ...))). */
function erfcFraction(x: number): number {
  let tail = x;
  for (let k = ERFC_FRACTION_DEPTH; k >= 1; k--) {
    tail = x + k / 2 / tail;
  }

  return exp(-x * x) / (SQRT_PI * tail);
}

/**
 * The standard normal cumulative distribution function, accurate to a relative error of about 1e-13 in both tails.
 * @param z - Any number.
 * @returns The probability that a standard normal variable is at most `z`.
 */
export function normalCdf(z: number): number {
  const scaled = Math.abs(z) / SQRT_TWO;
  const complement = scaled < ERF_SERIES_LIMIT ? 1 - erfSeries(scaled) : erfcFraction(scaled);

  return z < 0 ? complement / 2 : 1 - complement / 2;
}

/**
 * The expected improvement of a point below the best value so far, for minimisation.
 * @param prediction - The posterior mean and variance at the point.
 * @param best - The best (smallest) value so far.
 * @returns The expected amount by which the function at the point falls below `best`, never negative.
 */
export function expectedImprovement(
  prediction: Readonly<{ mean: number; variance: number }>,
  best: number,
): number {
  const deviation = Math.sqrt(prediction.variance);
  const gain = best - prediction.mean;
  if (deviation === 0) {
    return Math.max(0, gain);
  }
  const z = gain / deviation;

  return Math.max(0, gain * normalCdf(z) + deviation * normalPdf(z));
}
