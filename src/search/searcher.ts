import type { Candidate, ParameterSpace } from "./parameter.ts";

/** A candidate with its objective values, oriented so that smaller is better (see `orient` in objective.ts). */
export interface Evaluation {
  readonly candidate: Candidate;
  readonly objectives: readonly number[];
}

/**
 * What a searcher is built from: the space it explores, the number of objectives it is told about and the seed of the whole search.
 */
export interface SearcherContext {
  readonly space: ParameterSpace;
  readonly objectiveCount: number;
  readonly seed: number;
}

/**
 * A strategy that proposes candidates and learns from their evaluations.
 *
 * A searcher is a deterministic function of its construction and of the calls made on it, so a search replays exactly. `state()` is a plain JSON value from which the factory (called with the same options and that value) rebuilds an identical searcher.
 */
export interface Searcher<State = unknown> {
  readonly name: string;
  /**
   * Proposes up to `count` candidates, with ids that continue from the last call.
   * @param count - The most candidates wanted.
   * @returns The candidates; fewer than `count` when the searcher offers no more at the moment, none when it has finished or awaits results.
   */
  ask: (count: number) => Candidate[];
  /**
   * Reports the evaluations of candidates previously asked.
   * @param results - Evaluations, each with oriented objective values.
   */
  tell: (results: readonly Evaluation[]) => void;
  /**
   * Captures everything needed to resume.
   * @returns A JSON-serialisable value.
   */
  state: () => State;
}
