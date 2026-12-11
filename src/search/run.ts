import { at } from "./internal.ts";
import { objectiveValues, validateObjectives } from "./objective.ts";
import type { ObjectiveSpec } from "./objective.ts";
import { validateSpace } from "./parameter.ts";
import type { Candidate, ParameterSpace, ParameterValue } from "./parameter.ts";
import { mean, replicateSeed } from "./replicates.ts";
import type { Evaluation, Searcher, SearcherContext } from "./searcher.ts";

/** Runs work over items and returns the results in the order of the items, however the work is scheduled. A worker pool plugs in here. */
export interface Executor {
  map: <T, R>(items: readonly T[], work: (item: T) => Promise<R>) => Promise<R[]>;
}

/** Runs the work one item at a time, in order. */
export const sequentialExecutor: Executor = {
  map: async <T, R>(items: readonly T[], work: (item: T) => Promise<R>): Promise<R[]> =>
    items.reduce<Promise<R[]>>(async (chain, item) => {
      const results = await chain;
      results.push(await work(item));

      return results;
    }, Promise.resolve([])),
};

/** One run of the model: the candidate, which replicate it was, the seed the model received and the metrics it returned. Plain JSON. */
export interface EvaluationRecord {
  readonly candidate: Candidate;
  readonly replicate: number;
  readonly seed: number;
  readonly metrics: Readonly<Record<string, number>>;
}

export interface SearchOptions {
  readonly space: ParameterSpace;
  readonly objectives: readonly ObjectiveSpec[];
  /** Builds the searcher from the space, the number of objectives and the search seed. It is called afresh for every run, so a resumed search starts from a new searcher. */
  readonly searcher: (context: SearcherContext) => Searcher;
  /** The model: runs once with the given parameter values and seed and returns named metrics, each finite. */
  readonly evaluate: (
    values: Readonly<Record<string, ParameterValue>>,
    seed: number,
  ) => Promise<Record<string, number>> | Record<string, number>;
  /** The most model evaluations to spend. A candidate costs `replicates` of them, so the search ends after `floor(budget / replicates)` candidates. */
  readonly budget: number;
  /** Model runs per candidate, averaged. Replicate r uses the same seed for every candidate. */
  readonly replicates: number;
  readonly searchSeed: number;
  readonly executor?: Executor;
  /** How many candidates are asked for at once; a larger batch gives an executor more to run in parallel. The batch boundaries are part of what makes a search reproducible, so a resumed search needs the same value. Defaults to {@link DEFAULT_BATCH_SIZE}. */
  readonly batchSize?: number;
  /** The log of an earlier run of the same search to resume from: records found here are replayed instead of evaluated. */
  readonly log?: readonly EvaluationRecord[];
}

export interface SearchResult {
  /** Every model run, ordered by candidate id then replicate; JSON-serialisable. */
  readonly log: readonly EvaluationRecord[];
  /** One evaluation per candidate, in id order, with objectives averaged over replicates and oriented so smaller is better. */
  readonly evaluations: readonly Evaluation[];
}

/** The number of candidates asked for at once when `batchSize` is not given. */
export const DEFAULT_BATCH_SIZE = 8;

interface Job {
  readonly candidate: Candidate;
  readonly replicate: number;
}

function checkPositiveInteger(name: string, value: number): void {
  if (!Number.isInteger(value) || value < 1) {
    throw new RangeError(`${name} must be a positive integer`);
  }
}

function checkMetrics(metrics: Readonly<Record<string, number>>): Record<string, number> {
  const copy: Record<string, number> = {};
  for (const [name, value] of Object.entries(metrics)) {
    if (!Number.isFinite(value)) {
      throw new RangeError(`metric ${name} is not finite`);
    }
    copy[name] = value;
  }

  return copy;
}

/**
 * Runs a search: asks the searcher for batches of candidates, evaluates each with every replicate seed through the executor, appends the runs to the log in candidate and replicate order and tells the searcher the averaged, oriented objectives in candidate id order, until the budget is spent or the searcher has no more to offer. The result depends only on the options, never on the order in which the executor completes the work.
 * @param options - The search.
 * @returns The log and one evaluation per candidate.
 * @throws RangeError when an option is invalid or the model returns a non-finite metric or lacks an objective's metric.
 * @throws Error when `options.log` holds a record that does not match the run it is replayed into.
 */
export async function runSearch(options: SearchOptions): Promise<SearchResult> {
  validateSpace(options.space);
  validateObjectives(options.objectives);
  checkPositiveInteger("budget", options.budget);
  checkPositiveInteger("replicates", options.replicates);
  const batchSize = options.batchSize ?? DEFAULT_BATCH_SIZE;
  checkPositiveInteger("batchSize", batchSize);
  const executor = options.executor ?? sequentialExecutor;
  const prior = new Map<string, EvaluationRecord>();
  for (const record of options.log ?? []) {
    prior.set(`${String(record.candidate.id)}:${String(record.replicate)}`, record);
  }
  const searcher = options.searcher({
    space: options.space,
    objectiveCount: options.objectives.length,
    seed: options.searchSeed,
  });
  const candidateLimit = Math.floor(options.budget / options.replicates);
  const log: EvaluationRecord[] = [];
  const evaluations: Evaluation[] = [];
  let asked = 0;

  async function run(job: Job): Promise<EvaluationRecord> {
    const seed = replicateSeed(options.searchSeed, job.replicate);
    const earlier = prior.get(`${String(job.candidate.id)}:${String(job.replicate)}`);
    if (earlier !== undefined) {
      if (
        earlier.seed !== seed ||
        JSON.stringify(earlier.candidate.values) !== JSON.stringify(job.candidate.values)
      ) {
        throw new Error(
          `the log does not match this search at candidate ${String(job.candidate.id)}, replicate ${String(job.replicate)}`,
        );
      }

      return earlier;
    }
    const metrics = checkMetrics(await options.evaluate(job.candidate.values, seed));

    return {
      candidate: { id: job.candidate.id, values: { ...job.candidate.values } },
      replicate: job.replicate,
      seed,
      metrics,
    };
  }

  async function round(): Promise<void> {
    if (asked >= candidateLimit) {
      return;
    }
    const candidates = searcher.ask(Math.min(batchSize, candidateLimit - asked));
    if (candidates.length === 0) {
      return;
    }
    asked += candidates.length;
    const jobs: Job[] = candidates.flatMap((candidate) =>
      Array.from({ length: options.replicates }, (_, replicate) => ({ candidate, replicate })),
    );
    const records = (await executor.map(jobs, run)).toSorted(
      (a, b) => a.candidate.id - b.candidate.id || a.replicate - b.replicate,
    );
    log.push(...records);
    const told: Evaluation[] = candidates
      .toSorted((a, b) => a.id - b.id)
      .map((candidate) => {
        const own = records.filter((record) => record.candidate.id === candidate.id);
        const averaged: Record<string, number> = {};
        for (const spec of options.objectives) {
          averaged[spec.name] = mean(
            own.map((record) => {
              const value = record.metrics[spec.name];
              if (value === undefined) {
                throw new RangeError(`the model returned no metric ${spec.name}`);
              }

              return value;
            }),
          );
        }

        return { candidate, objectives: objectiveValues(options.objectives, averaged) };
      });
    searcher.tell(told);
    evaluations.push(...told);
    await round();
  }

  await round();

  return { log, evaluations };
}

/**
 * Resumes a search from the log of an earlier run: the searcher is rebuilt by replaying the log, so only model runs beyond it are evaluated and the result equals an uninterrupted search with the same options.
 * @param options - The same options as the original search (budget, replicates, batch size, seeds and searcher).
 * @param log - Some prefix of the original log, or all of it.
 * @returns The complete log and evaluations.
 */
export async function resumeFrom(
  options: Omit<SearchOptions, "log">,
  log: readonly EvaluationRecord[],
): Promise<SearchResult> {
  return runSearch({ ...options, log });
}

/**
 * The best evaluation of a single-objective search.
 * @param evaluations - Evaluations with oriented objectives.
 * @returns The evaluation with the smallest first objective; the earliest on a tie.
 * @throws RangeError when there are no evaluations.
 */
export function bestEvaluation(evaluations: readonly Evaluation[]): Evaluation {
  let best = at(evaluations, 0);
  for (const evaluation of evaluations) {
    if (
      (evaluation.objectives[0] ?? Number.POSITIVE_INFINITY) <
      (best.objectives[0] ?? Number.POSITIVE_INFINITY)
    ) {
      best = evaluation;
    }
  }

  return best;
}
