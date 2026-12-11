import { exp, log, powInt } from "../../core/math.ts";
import { createRng, createRngFromState } from "../../core/rng.ts";
import type { Rng, RngState } from "../../core/rng.ts";
import {
  at,
  expectArray,
  expectCount,
  expectNumber,
  expectNumberArray,
  expectRecord,
  expectRngState,
  field,
  mixSeed,
  range,
  SEARCHER_STREAM,
} from "../internal.ts";
import { dot, identity, symmetricEigen } from "../linear-algebra.ts";
import type { Matrix } from "../linear-algebra.ts";
import { decodeUnit, parameterNames, validateSpace } from "../parameter.ts";
import type { Candidate } from "../parameter.ts";
import type { Evaluation, Searcher, SearcherContext } from "../searcher.ts";
import { gaussian } from "../variation.ts";

/** The population size is `DEFAULT_POPULATION_BASE + floor(DEFAULT_POPULATION_LOG_FACTOR * ln n)` for n parameters, Hansen's default. */
const DEFAULT_POPULATION_BASE = 4;
const DEFAULT_POPULATION_LOG_FACTOR = 3;
/** The default initial step size, a third of the unit cube's side (Hansen recommends about 0.3 of the search range). */
const DEFAULT_SIGMA = 0.3;
/** The constant in the damping-free part of the step-size path's learning rate, c_sigma = (mu_eff + 2) / (n + mu_eff + STEP_PATH_SHIFT). */
const STEP_PATH_SHIFT = 5;
/** The constant in the covariance path's learning rate, c_c = (COVARIANCE_PATH_BASE + mu_eff / n) / (n + COVARIANCE_PATH_BASE + 2 mu_eff / n). */
const COVARIANCE_PATH_BASE = 4;
/** The offset in the rank-one learning rate, c_1 = 2 / ((n + RANK_ONE_OFFSET)^2 + mu_eff). */
const RANK_ONE_OFFSET = 1.3;
/** The coefficients of the expected length of a standard normal vector, E|z| ~ sqrt(n) (1 - 1 / (4 n) + 1 / (21 n^2)). */
const NORM_QUARTER = 4;
const NORM_TWENTY_FIRST = 21;
/** The step-size path is declared stalled, and the covariance path not updated, when its normalised length reaches `STALL_BASE + 2 / (n + 1)` times the expected length. */
const STALL_BASE = 1.4;
/** Eigenvalues below this fraction of the largest are raised to it, which bounds the condition number of the sampling distribution. */
const EIGENVALUE_FLOOR_RATIO = 1e-14;

/** What shapes a CMA-ES run beyond the search context. */
export interface CmaesOptions extends SearcherContext {
  /** The offspring per generation, at least 2. Defaults to `4 + floor(3 ln n)`; a larger population smooths a multimodal landscape. */
  readonly populationSize?: number;
  /** The initial step size in the units of the unit cube. Defaults to 0.3. */
  readonly initialSigma?: number;
  /** The initial mean, one coordinate in [0, 1] per parameter. Defaults to a point drawn uniformly from the search seed. */
  readonly initialMean?: readonly number[];
}

/** The strategy parameters that follow from the dimension and the population size. */
export interface CmaesParameters {
  readonly populationSize: number;
  /** The number of parents, floor(populationSize / 2). */
  readonly parents: number;
  /** The log-rank recombination weights of the parents, positive, decreasing and summing to 1. */
  readonly weights: readonly number[];
  /** The variance effective selection mass, 1 / sum of squared weights. */
  readonly effectiveMass: number;
  readonly stepPathRate: number;
  readonly stepDamping: number;
  readonly covariancePathRate: number;
  readonly rankOneRate: number;
  readonly rankMuRate: number;
  /** The expected length of a standard normal vector of this dimension. */
  readonly expectedNorm: number;
}

/** The state of the CMA-ES searcher: the distribution, its two evolution paths and the generation in progress. */
export interface CmaesState {
  readonly rng: RngState;
  readonly generation: number;
  readonly mean: readonly number[];
  readonly sigma: number;
  readonly covariance: readonly (readonly number[])[];
  readonly stepPath: readonly number[];
  readonly covariancePath: readonly number[];
  /** The repaired unit-cube points of the current generation, issued in order from `issued`. */
  readonly plan: readonly (readonly number[])[];
  /** The id of the first candidate of the current generation; ids continue consecutively. */
  readonly planStart: number;
  readonly issued: number;
  /** The oriented objective of each planned point, null until told. */
  readonly objectives: readonly (number | null)[];
}

/**
 * The strategy parameters of CMA-ES (Hansen, "The CMA Evolution Strategy: A Tutorial", 2016, equations 49 to 58) for a dimension and a population size.
 * @param dimension - The number of parameters, at least 1.
 * @param populationSize - The offspring per generation, at least 2.
 * @returns The parameters.
 * @throws RangeError when an argument is not an integer in range.
 */
export function cmaesParameters(dimension: number, populationSize: number): CmaesParameters {
  if (!Number.isInteger(dimension) || dimension < 1) {
    throw new RangeError("the dimension must be a positive integer");
  }
  if (!Number.isInteger(populationSize) || populationSize < 2) {
    throw new RangeError("the population size must be an integer of at least 2");
  }
  const parents = Math.floor(populationSize / 2);
  const raw = range(parents).map((i) => log((populationSize + 1) / 2) - log(i + 1));
  const total = raw.reduce((sum, value) => sum + value, 0);
  const weights = raw.map((value) => value / total);
  const effectiveMass = 1 / weights.reduce((sum, weight) => sum + weight * weight, 0);
  const stepPathRate = (effectiveMass + 2) / (dimension + effectiveMass + STEP_PATH_SHIFT);
  const stepDamping =
    1 + 2 * Math.max(0, Math.sqrt((effectiveMass - 1) / (dimension + 1)) - 1) + stepPathRate;
  const covariancePathRate =
    (COVARIANCE_PATH_BASE + effectiveMass / dimension) /
    (dimension + COVARIANCE_PATH_BASE + (2 * effectiveMass) / dimension);
  const rankOneRate =
    2 / ((dimension + RANK_ONE_OFFSET) * (dimension + RANK_ONE_OFFSET) + effectiveMass);
  const rankMuRate = Math.min(
    1 - rankOneRate,
    (2 * (effectiveMass - 2 + 1 / effectiveMass)) /
      ((dimension + 2) * (dimension + 2) + effectiveMass),
  );
  const expectedNorm =
    Math.sqrt(dimension) *
    (1 - 1 / (NORM_QUARTER * dimension) + 1 / (NORM_TWENTY_FIRST * dimension * dimension));

  return {
    populationSize,
    parents,
    weights,
    effectiveMass,
    stepPathRate,
    stepDamping,
    covariancePathRate,
    rankOneRate,
    rankMuRate,
    expectedNorm,
  };
}

/**
 * Repairs a coordinate into [0, 1] by reflection: the line is folded at 0 and at 1, so a value just outside lands just inside, however far outside it is.
 * @param value - Any finite number.
 * @returns The folded value, in [0, 1].
 */
export function reflectUnit(value: number): number {
  const wrapped = value % 2;
  const positive = wrapped < 0 ? wrapped + 2 : wrapped;

  return positive > 1 ? 2 - positive : positive;
}

/** The sampling distribution of a covariance matrix: its eigenvectors and the square roots of its eigenvalues, the latter floored. */
interface Axes {
  readonly directions: readonly (readonly number[])[];
  readonly scales: readonly number[];
}

function axesOf(covariance: Matrix): Axes {
  const { values, vectors } = symmetricEigen(covariance);
  const floor = EIGENVALUE_FLOOR_RATIO * Math.max(...values);

  return { directions: vectors, scales: values.map((value) => Math.sqrt(Math.max(value, floor))) };
}

/** The vector sum over j of coordinates_j times direction_j: the point with the given coordinates in the basis of the eigenvectors. */
function combine(axes: Axes, coordinates: readonly number[], dimension: number): number[] {
  const result = Array.from({ length: dimension }, () => 0);
  for (const [j, direction] of axes.directions.entries()) {
    const factor = at(coordinates, j);
    for (const [i, component] of direction.entries()) {
      result[i] = at(result, i) + factor * component;
    }
  }

  return result;
}

/** Draws one generation of unit-cube points: x = mean + sigma B D z, repaired by reflection. */
function sample(
  rng: Readonly<Rng>,
  model: { mean: readonly number[]; sigma: number; axes: Axes },
  populationSize: number,
): number[][] {
  const dimension = model.mean.length;

  return Array.from({ length: populationSize }, () => {
    const z = Array.from({ length: dimension }, (_, j) => at(model.axes.scales, j) * gaussian(rng));
    const step = combine(model.axes, z, dimension);

    return step.map((value, i) => reflectUnit(at(model.mean, i) + model.sigma * value));
  });
}

function readMatrix(value: unknown, dimension: number): Matrix {
  const rows = expectArray(value, "the covariance").map((row) =>
    expectNumberArray(row, "a covariance row"),
  );
  if (rows.length !== dimension || rows.some((row) => row.length !== dimension)) {
    throw new RangeError("the restored covariance does not fit the space");
  }

  return rows;
}

function readVector(value: unknown, what: string, length: number): number[] {
  const vector = expectNumberArray(value, what);
  if (vector.length !== length) {
    throw new RangeError(`the restored ${what} does not fit the space`);
  }

  return vector;
}

/**
 * CMA-ES (covariance matrix adaptation evolution strategy; Hansen and Ostermeier 2001, Hansen 2016) for one objective on the unit cube, with weighted recombination, cumulative step-size adaptation, and the rank-one and rank-mu covariance updates. Each generation draws `populationSize` points from a Gaussian with the current mean, step size and covariance; once all are evaluated, the best half move the mean, the step size follows the length of the evolution path of the mean and the covariance learns the directions of successful steps.
 *
 * Boundary handling is repair by reflection: a sampled coordinate outside [0, 1] is folded back into the cube (see {@link reflectUnit}), the folded point is what is evaluated, and the update uses the folded point's displacement from the mean, so the distribution adapts to the boundary. The covariance is decomposed by the Jacobi method of `symmetricEigen` every generation; eigenvalues below 1e-14 times the largest are raised to that floor.
 *
 * Objectives from replicates are averaged before the searcher sees them, so a noisy model works, though CMA-ES is then best given a larger population.
 * @param options - The context and the optional population size, initial step size and initial mean.
 * @param restored - A value from `state()` to resume from.
 * @returns The searcher.
 * @throws RangeError when there is not exactly one objective, an option is invalid or the restored state does not fit.
 */
export function createCmaesSearcher(
  options: CmaesOptions,
  restored?: unknown,
): Searcher<CmaesState> {
  validateSpace(options.space);
  if (options.objectiveCount !== 1) {
    throw new RangeError("CMA-ES optimises one objective");
  }
  const dimension = parameterNames(options.space).length;
  const populationSize =
    options.populationSize ??
    DEFAULT_POPULATION_BASE + Math.floor(DEFAULT_POPULATION_LOG_FACTOR * log(dimension));
  const strategy = cmaesParameters(dimension, populationSize);
  const initialSigma = options.initialSigma ?? DEFAULT_SIGMA;
  if (!(initialSigma > 0) || !Number.isFinite(initialSigma)) {
    throw new RangeError("the initial step size must be positive");
  }
  if (
    options.initialMean !== undefined &&
    (options.initialMean.length !== dimension ||
      options.initialMean.some((value) => !(value >= 0 && value <= 1)))
  ) {
    throw new RangeError("the initial mean needs one coordinate in [0, 1] per parameter");
  }
  let rng = createRng(mixSeed(options.seed, SEARCHER_STREAM));
  let generation = 0;
  let mean: number[] =
    options.initialMean === undefined
      ? Array.from({ length: dimension }, () => rng.nextFloat())
      : [...options.initialMean];
  let sigma = initialSigma;
  let covariance: Matrix = identity(dimension);
  let stepPath: number[] = Array.from({ length: dimension }, () => 0);
  let covariancePath: number[] = Array.from({ length: dimension }, () => 0);
  let plan: number[][] = [];
  let planStart = 0;
  let issued = 0;
  let objectives: (number | null)[] = [];
  if (restored !== undefined) {
    const record = expectRecord(restored, "the CMA-ES state");
    rng = createRngFromState(expectRngState(field(record, "rng"), "rng"));
    generation = expectCount(field(record, "generation"), "generation");
    mean = readVector(field(record, "mean"), "mean", dimension);
    sigma = expectNumber(field(record, "sigma"), "sigma");
    covariance = readMatrix(field(record, "covariance"), dimension);
    stepPath = readVector(field(record, "stepPath"), "step path", dimension);
    covariancePath = readVector(field(record, "covariancePath"), "covariance path", dimension);
    plan = expectArray(field(record, "plan"), "plan").map((point) =>
      readVector(point, "planned point", dimension),
    );
    planStart = expectCount(field(record, "planStart"), "planStart");
    issued = expectCount(field(record, "issued"), "issued");
    objectives = expectArray(field(record, "objectives"), "objectives").map((value) =>
      value === null ? null : expectNumber(value, "an objective"),
    );
    if (
      plan.length !== populationSize ||
      objectives.length !== populationSize ||
      issued > populationSize
    ) {
      throw new RangeError("the restored generation does not fit the population size");
    }
  }
  let axes = axesOf(covariance);
  if (restored === undefined) {
    plan = sample(rng, { mean, sigma, axes }, populationSize);
    objectives = plan.map(() => null);
  }

  /** The recombination, path and covariance updates of one finished generation. */
  function advance(values: readonly number[]): void {
    const ranking = range(populationSize).toSorted(
      (a, b) => at(values, a) - at(values, b) || a - b,
    );
    const steps = ranking
      .slice(0, strategy.parents)
      .map((index) => at(plan, index).map((x, i) => (x - at(mean, i)) / sigma));
    const meanStep = Array.from({ length: dimension }, (_, i) =>
      steps.reduce((sum, step, rank) => sum + at(strategy.weights, rank) * at(step, i), 0),
    );
    const { stepPathRate, stepDamping, covariancePathRate, rankOneRate, rankMuRate } = strategy;
    const whitened = axes.directions.map(
      (direction, j) => dot(direction, meanStep) / at(axes.scales, j),
    );
    const inverseRoot = combine(axes, whitened, dimension);
    const stepGain = Math.sqrt(stepPathRate * (2 - stepPathRate) * strategy.effectiveMass);
    stepPath = stepPath.map(
      (value, i) => (1 - stepPathRate) * value + stepGain * at(inverseRoot, i),
    );
    const stepPathLength = Math.sqrt(dot(stepPath, stepPath));
    const decay = Math.sqrt(1 - powInt(1 - stepPathRate, 2 * (generation + 1)));
    const stalled =
      stepPathLength / decay / strategy.expectedNorm >= STALL_BASE + 2 / (dimension + 1);
    const pathGain = stalled
      ? 0
      : Math.sqrt(covariancePathRate * (2 - covariancePathRate) * strategy.effectiveMass);
    covariancePath = covariancePath.map(
      (value, i) => (1 - covariancePathRate) * value + pathGain * at(meanStep, i),
    );
    const stallCorrection = stalled ? covariancePathRate * (2 - covariancePathRate) : 0;
    const keep = 1 + rankOneRate * stallCorrection - rankOneRate - rankMuRate;
    covariance = covariance.map((row, i) =>
      row.map((value, j) => {
        const rankMu = steps.reduce(
          (sum, step, rank) => sum + at(strategy.weights, rank) * at(step, i) * at(step, j),
          0,
        );

        return (
          keep * value +
          rankOneRate * at(covariancePath, i) * at(covariancePath, j) +
          rankMuRate * rankMu
        );
      }),
    );
    mean = mean.map((value, i) => value + sigma * at(meanStep, i));
    sigma *= exp((stepPathRate / stepDamping) * (stepPathLength / strategy.expectedNorm - 1));
    generation += 1;
    axes = axesOf(covariance);
    planStart += populationSize;
    issued = 0;
    plan = sample(rng, { mean, sigma, axes }, populationSize);
    objectives = plan.map(() => null);
  }

  return {
    name: "cmaes",
    ask(count: number): Candidate[] {
      const batch = Math.min(count, populationSize - issued);
      const candidates = Array.from({ length: batch }, (_, k) => ({
        id: planStart + issued + k,
        values: decodeUnit(options.space, at(plan, issued + k)),
      }));
      issued += batch;

      return candidates;
    },
    tell(results: readonly Evaluation[]): void {
      for (const result of results) {
        const index = result.candidate.id - planStart;
        if (!Number.isInteger(index) || index < 0 || index >= issued) {
          throw new RangeError(`candidate ${String(result.candidate.id)} is not pending`);
        }
        if (at(objectives, index) !== null) {
          throw new RangeError(`candidate ${String(result.candidate.id)} was already told`);
        }
        if (result.objectives.length !== 1) {
          throw new RangeError("CMA-ES optimises one objective");
        }
        objectives[index] = at(result.objectives, 0);
      }
      const told = objectives.filter((value): value is number => value !== null);
      if (told.length === populationSize) {
        advance(told);
      }
    },
    state: () => ({
      rng: rng.state(),
      generation,
      mean: [...mean],
      sigma,
      covariance: covariance.map((row) => [...row]),
      stepPath: [...stepPath],
      covariancePath: [...covariancePath],
      plan: plan.map((point) => [...point]),
      planStart,
      issued,
      objectives: [...objectives],
    }),
  };
}
