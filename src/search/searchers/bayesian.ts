import { createRng, createRngFromState } from "../../core/rng.ts";
import type { RngState } from "../../core/rng.ts";
import {
  expectedImprovement,
  fitGaussianProcess,
  fitHyperparameters,
} from "../gaussian-process.ts";
import type { Hyperparameters } from "../gaussian-process.ts";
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
  SEARCHER_STREAM,
} from "../internal.ts";
import { decodeUnit, parameterNames, validateSpace } from "../parameter.ts";
import type { Candidate } from "../parameter.ts";
import type { Evaluation, Searcher, SearcherContext } from "../searcher.ts";
import { clampUnit, gaussian } from "../variation.ts";
import { createSobolSequence, readSobolState } from "./sobol.ts";
import type { SobolState } from "./sobol.ts";

/** The initial design has `INITIAL_PER_DIMENSION * (n + 1)` points for n parameters when `initialSamples` is not given. */
const INITIAL_PER_DIMENSION = 2;
/** The Sobol candidates scored by expected improvement at every proposal, when `candidateCount` is not given. */
const DEFAULT_CANDIDATE_COUNT = 512;
/** The perturbations of the best point so far scored at every proposal, when `localCount` is not given. */
const DEFAULT_LOCAL_COUNT = 128;
/** The standard deviations, in the units of the unit cube, of the perturbations of the incumbent, used in turn. */
const LOCAL_COARSE = 0.1;
const LOCAL_MEDIUM = 0.03;
const LOCAL_FINE = 0.01;
const LOCAL_SCALES = [LOCAL_COARSE, LOCAL_MEDIUM, LOCAL_FINE];
/** Targets with a standard deviation below this are not rescaled, so a constant objective does not divide by zero. */
const MIN_SPREAD = 1e-12;
/** The fewest evaluated points from which a surrogate is fitted. */
const MIN_OBSERVATIONS = 2;

/** What shapes a Bayesian optimisation run beyond the search context. */
export interface BayesianOptions extends SearcherContext {
  /** The points of the Sobol initial design, at least 2. Defaults to `2 * (n + 1)` for n parameters. */
  readonly initialSamples?: number;
  /** The scrambled Sobol points scored by expected improvement at every proposal. Defaults to 512. */
  readonly candidateCount?: number;
  /** The Gaussian perturbations of the best point so far scored at every proposal, in addition to the Sobol points. Defaults to 128. */
  readonly localCount?: number;
}

/** A point asked and not yet told. */
interface Pending {
  readonly id: number;
  readonly point: readonly number[];
}

/** An evaluated point of the unit cube with its oriented objective. */
interface Observation {
  readonly point: readonly number[];
  readonly objective: number;
}

/** The state of the Bayesian searcher: the design in progress, the observations, the points awaiting results and the last fitted hyperparameters. */
export interface BayesianState {
  readonly rng: RngState;
  readonly nextId: number;
  readonly design: SobolState;
  readonly designIssued: number;
  readonly pending: readonly Pending[];
  readonly observations: readonly Observation[];
  readonly hyperparameters: Hyperparameters | null;
}

function readPoint(value: unknown, dimension: number, what: string): number[] {
  const point = expectNumberArray(value, what);
  if (point.length !== dimension) {
    throw new RangeError(`${what} does not fit the space`);
  }

  return point;
}

function readHyperparameters(value: unknown, dimension: number): Hyperparameters | null {
  if (value === null) {
    return null;
  }
  const record = expectRecord(value, "the hyperparameters");

  return {
    lengthScales: readPoint(field(record, "lengthScales"), dimension, "the length scales"),
    signalVariance: expectNumber(field(record, "signalVariance"), "the signal variance"),
    noiseVariance: expectNumber(field(record, "noiseVariance"), "the noise variance"),
  };
}

function readPending(value: unknown, dimension: number): Pending {
  const record = expectRecord(value, "a pending point");

  return {
    id: expectCount(field(record, "id"), "a pending id"),
    point: readPoint(field(record, "point"), dimension, "a pending point"),
  };
}

function readObservation(value: unknown, dimension: number): Observation {
  const record = expectRecord(value, "an observation");

  return {
    point: readPoint(field(record, "point"), dimension, "an observation point"),
    objective: expectNumber(field(record, "objective"), "an observation objective"),
  };
}

function checkCount(name: string, value: number, least: number): void {
  if (!Number.isInteger(value) || value < least) {
    throw new RangeError(`${name} must be an integer of at least ${String(least)}`);
  }
}

/**
 * Bayesian optimisation of one objective on the unit cube with a Gaussian process surrogate. The first `initialSamples` candidates are a scrambled Sobol design. After that every proposal fits a zero-mean Gaussian process with a Matern 5/2 kernel, one length scale per parameter (automatic relevance determination), a signal variance and an observation noise variance to the standardised objectives, with the hyperparameters set by maximising the log marginal likelihood (a small deterministic grid, then coordinate search, warm-started from the last fit; see `fitHyperparameters`). The noise variance is what lets a replicated, noisy objective be modelled as such. The proposal maximises expected improvement over the best predicted value among a freshly scrambled Sobol candidate set plus Gaussian perturbations of the best evaluated point, all drawn from the seeded generator. A batch of several proposals is built one point at a time, each later point assuming the earlier ones took their predicted values (the kriging believer), so a batch spreads out.
 *
 * Cost grows cubically with the number of evaluated points, so it suits the expensive models and small budgets it is meant for, not thousands of evaluations. A searcher asked for proposals while earlier candidates still await results offers none.
 * @param options - The context and the optional design size and candidate counts.
 * @param restored - A value from `state()` to resume from.
 * @returns The searcher.
 * @throws RangeError when there is not exactly one objective, an option is invalid or the restored state does not fit.
 */
export function createBayesianSearcher(
  options: BayesianOptions,
  restored?: unknown,
): Searcher<BayesianState> {
  validateSpace(options.space);
  if (options.objectiveCount !== 1) {
    throw new RangeError("Bayesian optimisation optimises one objective");
  }
  const dimension = parameterNames(options.space).length;
  const initialSamples = options.initialSamples ?? INITIAL_PER_DIMENSION * (dimension + 1);
  const candidateCount = options.candidateCount ?? DEFAULT_CANDIDATE_COUNT;
  const localCount = options.localCount ?? DEFAULT_LOCAL_COUNT;
  checkCount("initialSamples", initialSamples, MIN_OBSERVATIONS);
  checkCount("candidateCount", candidateCount, 1);
  checkCount("localCount", localCount, 0);
  let rng = createRng(mixSeed(options.seed, SEARCHER_STREAM));
  const shifts = Array.from({ length: dimension }, () => rng.nextU32());
  let designState: SobolState | undefined;
  let designIssued = 0;
  let nextId = 0;
  let pending: Pending[] = [];
  let observations: Observation[] = [];
  let hyperparameters: Hyperparameters | null = null;
  if (restored !== undefined) {
    const record = expectRecord(restored, "the Bayesian state");
    rng = createRngFromState(expectRngState(field(record, "rng"), "rng"));
    nextId = expectCount(field(record, "nextId"), "nextId");
    designState = readSobolState(field(record, "design"));
    designIssued = expectCount(field(record, "designIssued"), "designIssued");
    pending = expectArray(field(record, "pending"), "pending").map((entry) =>
      readPending(entry, dimension),
    );
    observations = expectArray(field(record, "observations"), "observations").map((entry) =>
      readObservation(entry, dimension),
    );
    hyperparameters = readHyperparameters(field(record, "hyperparameters"), dimension);
  }
  const design = createSobolSequence(
    dimension,
    designState === undefined ? { shifts } : { shifts, restored: designState },
  );

  function issue(points: readonly (readonly number[])[]): Candidate[] {
    return points.map((point) => {
      const id = nextId++;
      pending.push({ id, point: [...point] });

      return { id, values: decodeUnit(options.space, point) };
    });
  }

  /** The best-first points to score: scrambled Sobol points, then perturbations of the incumbent. */
  function candidatePoints(incumbent: readonly number[]): number[][] {
    const sequence = createSobolSequence(dimension, {
      shifts: Array.from({ length: dimension }, () => rng.nextU32()),
    });
    const sobol = Array.from({ length: candidateCount }, () => sequence.next());
    const local = Array.from({ length: localCount }, (_, k) => {
      const scale = at(LOCAL_SCALES, k % LOCAL_SCALES.length);

      return incumbent.map((coordinate) => clampUnit(coordinate + scale * gaussian(rng)));
    });

    return [...sobol, ...local];
  }

  function propose(count: number): number[][] {
    const points = observations.map((observation) => [...observation.point]);
    const raw = observations.map((observation) => observation.objective);
    const centre = raw.reduce((sum, value) => sum + value, 0) / raw.length;
    const variance =
      raw.reduce((sum, value) => sum + (value - centre) * (value - centre), 0) / raw.length;
    const spread = Math.sqrt(variance) < MIN_SPREAD ? 1 : Math.sqrt(variance);
    const targets = raw.map((value) => (value - centre) / spread);
    hyperparameters = fitHyperparameters(points, targets, hyperparameters ?? undefined);
    const fitted = fitGaussianProcess(points, targets, hyperparameters);
    let best = Math.min(...points.map((point) => fitted.predict(point).mean));
    let incumbent = at(points, 0);
    let incumbentObjective = at(raw, 0);
    for (const [i, value] of raw.entries()) {
      if (value < incumbentObjective) {
        incumbent = at(points, i);
        incumbentObjective = value;
      }
    }
    const candidates = candidatePoints(incumbent);
    const chosen: number[][] = [];
    for (let pick = 0; pick < count; pick++) {
      const process = pick === 0 ? fitted : fitGaussianProcess(points, targets, hyperparameters);
      let winner = at(candidates, 0);
      let winnerMean = 0;
      let winnerScore = Number.NEGATIVE_INFINITY;
      let winnerVariance = Number.NEGATIVE_INFINITY;
      for (const candidate of candidates) {
        const prediction = process.predict(candidate);
        const score = expectedImprovement(prediction, best);
        if (
          score > winnerScore ||
          (score === winnerScore && prediction.variance > winnerVariance)
        ) {
          winner = candidate;
          winnerMean = prediction.mean;
          winnerScore = score;
          winnerVariance = prediction.variance;
        }
      }
      chosen.push(winner);
      points.push(winner);
      targets.push(winnerMean);
      best = Math.min(best, winnerMean);
    }

    return chosen;
  }

  return {
    name: "bayesian",
    ask(count: number): Candidate[] {
      if (designIssued < initialSamples) {
        const batch = Math.min(count, initialSamples - designIssued);
        designIssued += batch;

        return issue(Array.from({ length: batch }, () => design.next()));
      }
      if (pending.length > 0 || observations.length < MIN_OBSERVATIONS) {
        return [];
      }

      return issue(propose(count));
    },
    tell(results: readonly Evaluation[]): void {
      for (const result of results) {
        const index = pending.findIndex((entry) => entry.id === result.candidate.id);
        const entry = pending[index];
        if (entry === undefined) {
          throw new RangeError(`candidate ${String(result.candidate.id)} is not pending`);
        }
        if (result.objectives.length !== 1) {
          throw new RangeError("Bayesian optimisation optimises one objective");
        }
        pending.splice(index, 1);
        observations.push({ point: entry.point, objective: at(result.objectives, 0) });
      }
    },
    state: () => ({
      rng: rng.state(),
      nextId,
      design: design.state(),
      designIssued,
      pending: pending.map((entry) => ({ id: entry.id, point: [...entry.point] })),
      observations: observations.map((observation) => ({
        point: [...observation.point],
        objective: observation.objective,
      })),
      hyperparameters:
        hyperparameters === null
          ? null
          : { ...hyperparameters, lengthScales: [...hyperparameters.lengthScales] },
    }),
  };
}
