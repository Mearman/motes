import { at } from "./internal.ts";
import { decodeUnit, parameterNames, validateSpace } from "./parameter.ts";
import type { ParameterSpace, ParameterValue } from "./parameter.ts";
import { mean, replicateSeed } from "./replicates.ts";
import { sequentialExecutor } from "./run.ts";
import type { Executor } from "./run.ts";
import { morrisDesign, morrisIndices } from "./sensitivity/morris.ts";
import type { MorrisIndices } from "./sensitivity/morris.ts";
import { sobolDesign, sobolIndices } from "./sensitivity/sobol-indices.ts";
import type { IndexEstimate } from "./sensitivity/sobol-indices.ts";

/** What every sensitivity analysis of a model needs. */
export interface AnalysisOptions {
  readonly space: ParameterSpace;
  /** The model: runs once with the given parameter values and seed and returns named metrics, each finite. */
  readonly evaluate: (
    values: Readonly<Record<string, ParameterValue>>,
    seed: number,
  ) => Promise<Record<string, number>> | Record<string, number>;
  /** The metric whose sensitivity to the parameters is analysed. */
  readonly metric: string;
  /** Model runs per design point, averaged. Replicate r uses the same seed at every point, as in a search. */
  readonly replicates: number;
  readonly seed: number;
  readonly executor?: Executor;
}

/** The options of a Morris screening of a model. */
export interface MorrisAnalysisOptions extends AnalysisOptions {
  /** The number of levels per parameter, an even integer of at least 2. */
  readonly levels: number;
  /** The number of trajectories, at least 2; each costs one more run per point than there are parameters. */
  readonly trajectories: number;
}

/** The options of a Sobol analysis of a model. */
export interface SobolAnalysisOptions extends AnalysisOptions {
  /** The rows of each sample matrix, at least 2; the model runs at `samples * (parameters + 2)` points. */
  readonly samples: number;
  /** The bootstrap resamples behind the intervals; see `SobolIndicesOptions`. */
  readonly resamples?: number;
}

/** The first-order and total-effect indices of one parameter. */
export interface SobolParameterIndices {
  readonly firstOrder: IndexEstimate;
  readonly total: IndexEstimate;
}

/**
 * Runs the model at unit-cube points, `replicates` times each with the replicate seeds of a search, and averages the chosen metric.
 * @param options - The model, metric, replicates, seed and executor.
 * @param points - The points of the unit cube.
 * @returns The averaged metric at each point, in order.
 * @throws RangeError when `replicates` is not a positive integer or the model returns no such metric or a non-finite one.
 */
async function measure(
  options: AnalysisOptions,
  points: readonly (readonly number[])[],
): Promise<number[]> {
  if (!Number.isInteger(options.replicates) || options.replicates < 1) {
    throw new RangeError("replicates must be a positive integer");
  }
  const jobs = points.flatMap((point, index) =>
    Array.from({ length: options.replicates }, (_, replicate) => ({ index, point, replicate })),
  );
  const values = await (options.executor ?? sequentialExecutor).map(jobs, async (job) => {
    const metrics = await options.evaluate(
      decodeUnit(options.space, job.point),
      replicateSeed(options.seed, job.replicate),
    );
    const value = metrics[options.metric];
    if (value === undefined || !Number.isFinite(value)) {
      throw new RangeError(`the model returned no finite metric ${options.metric}`);
    }

    return value;
  });

  return points.map((_, index) =>
    mean(values.slice(index * options.replicates, (index + 1) * options.replicates)),
  );
}

/** Pairs each parameter name with its result. */
function byName<T>(space: ParameterSpace, results: readonly T[]): Record<string, T> {
  return Object.fromEntries(parameterNames(space).map((name, i) => [name, at(results, i)]));
}

/**
 * Morris elementary-effects screening of a model's metric over its parameter space: the parameters are moved one at a time along random trajectories of the unit cube, decoded with `decodeUnit` (so a logarithmic, integer or choice parameter moves on its own scale), and the model runs `replicates` times at each point with the replicate seeds of a search.
 * @param options - The model, space, metric, replicates, seed, levels and trajectories.
 * @returns For each parameter name, the mean (`mu`), mean absolute (`muStar`) and spread (`sigma`) of its elementary effects, which are changes of the metric per unit of the parameter's unit-cube coordinate.
 * @throws RangeError when an option is out of range or the model does not return the metric.
 */
export async function analyseMorris(
  options: MorrisAnalysisOptions,
): Promise<Record<string, MorrisIndices>> {
  validateSpace(options.space);
  const design = morrisDesign({
    dimension: parameterNames(options.space).length,
    levels: options.levels,
    trajectories: options.trajectories,
    seed: options.seed,
  });
  const flat = await measure(options, design.points.flat());
  const size = at(design.points, 0).length;
  const outputs = design.points.map((_, t) => flat.slice(t * size, (t + 1) * size));

  return byName(options.space, morrisIndices(design, outputs));
}

/**
 * Sobol first-order and total-effect sensitivity analysis of a model's metric over its parameter space, by the Saltelli scheme with bootstrap confidence intervals. Points are decoded with `decodeUnit`, and the model runs `replicates` times at each with the replicate seeds of a search, so the metric analysed is the replicate mean.
 * @param options - The model, space, metric, replicates, seed, samples and resamples.
 * @returns For each parameter name, its first-order and total-effect indices with intervals.
 * @throws RangeError when an option is out of range, the model does not return the metric or the metric is constant.
 */
export async function analyseSobol(
  options: SobolAnalysisOptions,
): Promise<Record<string, SobolParameterIndices>> {
  validateSpace(options.space);
  const dimension = parameterNames(options.space).length;
  const indexOptions = {
    dimension,
    samples: options.samples,
    seed: options.seed,
    ...(options.resamples === undefined ? {} : { resamples: options.resamples }),
  };
  const design = sobolDesign(indexOptions);
  const flat = await measure(options, [...design.a, ...design.b, ...design.ab.flat()]);
  const rows = options.samples;
  const column = (k: number): number[] => flat.slice(k * rows, (k + 1) * rows);
  const indices = sobolIndices(indexOptions, {
    a: column(0),
    b: column(1),
    ab: design.ab.map((_, i) => column(i + 2)),
  });

  return byName(
    options.space,
    indices.firstOrder.map((firstOrder, i) => ({ firstOrder, total: at(indices.total, i) })),
  );
}
