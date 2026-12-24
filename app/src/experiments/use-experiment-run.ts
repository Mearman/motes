import { useCallback, useEffect, useRef, useState } from "react";
import { createAnalysis, createSearch, mergeAnalysisLogs, summariseLog } from "@mearman/motes-wasm";
import type {
  AnalysisOutcome,
  EvaluationRecord,
  LogSummary,
  RunRequest,
  Search,
  SearchOptions,
} from "@mearman/motes-wasm";
import { analysisOptions, searchOptions, WHOLE } from "./experiment.ts";
import type { Experiment } from "./experiment.ts";
import { primeFromLog, runPool } from "./pool.ts";
import type { Evaluator, Pool, PoolState } from "./pool.ts";
import type { Target } from "./target.ts";
import { jobOf, startWorkers } from "./workers.ts";
import type { WorkerPool } from "./workers.ts";

/** What the page shows of a search: where it is, every record told so far, their statistics, and the finished log. */
export interface SearchView {
  readonly status: PoolState | "idle";
  readonly error?: string;
  /** A note about the run, such as how much of a dropped log it reused. */
  readonly notice?: string;
  /** Every record told, in the order told; a resumed search starts with the log's. */
  readonly records: readonly EvaluationRecord[];
  readonly summary?: LogSummary;
  /** The log the search keeps, once done: the shard's records for a shard. */
  readonly log?: readonly EvaluationRecord[];
  /** The experiment the records belong to, which the form may since have changed. */
  readonly experiment?: Experiment;
}

/** Records a search starts from: a log dropped on the page, or the runs it had told before its page was left. */
export interface PriorRuns {
  readonly records: readonly EvaluationRecord[];
  readonly from: "log" | "earlier";
}

/** What the page can do to a search. */
export interface SearchControls {
  readonly view: SearchView;
  /** Starts the experiment afresh, or from records it had told before: those of a log, or those of its page before it was left. */
  readonly start: (experiment: Experiment, workers: number, prior?: PriorRuns) => void;
  readonly pause: () => void;
  readonly resume: () => void;
  readonly cancel: () => void;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** A running search and everything that must be stopped with it. */
interface Running {
  readonly search: Search;
  readonly workers: WorkerPool;
  readonly pool: Pool;
}

/**
 * Runs experiments on a pool of module workers: the main thread owns the step search and redraws at most once a frame however fast records arrive, so the page stays responsive.
 * @param initial - The search as its page last showed it, when the page is opened again, or `undefined` for none yet.
 * @param target - The model of the page's experiments, which never changes while the page is open.
 * @returns The view of the current search and its controls.
 */
export function useExperimentRun(initial: SearchView | undefined, target: Target): SearchControls {
  const [view, setView] = useState<SearchView>(initial ?? { records: [], status: "idle" });
  const running = useRef<Running | undefined>(undefined);
  const frame = useRef<number | undefined>(undefined);

  const stop = useCallback((): void => {
    const current = running.current;
    running.current = undefined;
    if (current !== undefined) {
      current.pool.cancel();
      current.workers.terminate();
      current.search[Symbol.dispose]();
    }
    if (frame.current !== undefined) {
      cancelAnimationFrame(frame.current);
      frame.current = undefined;
    }
  }, []);

  useEffect(() => stop, [stop]);

  const start = useCallback(
    (experiment: Experiment, workers: number, prior?: PriorRuns): void => {
      stop();
      let options: SearchOptions;
      let search: Search;
      let queued: readonly RunRequest[];
      let reused: readonly EvaluationRecord[];
      let notice: string | undefined;
      try {
        options = searchOptions(experiment, target);
        search = createSearch(options);
        const primed = primeFromLog(search, prior?.records ?? []);
        ({ queued, reused } = primed);
        if (prior?.from === "log") {
          notice = `Reused ${String(reused.length)} runs from the log${primed.unused > 0 ? `; ${String(primed.unused)} of its runs are beyond this search and were left out` : ""}.`;
        } else if (prior?.from === "earlier" && reused.length > 0) {
          notice = `Carried on from the ${String(reused.length)} runs finished before the page was left.`;
        }
      } catch (error) {
        setView({ error: message(error), experiment, records: [], status: "failed" });

        return;
      }
      const records: EvaluationRecord[] = [...reused];
      const redraw = (status: PoolState, error?: string): void => {
        frame.current = undefined;
        let summary: LogSummary | undefined;
        let problem = error;
        try {
          summary = summariseLog(options, records);
        } catch (failure) {
          problem = message(failure);
        }
        const log = status === "done" ? search.outcome().log : undefined;
        setView({
          experiment,
          records: [...records],
          status: problem === undefined ? status : "failed",
          ...(problem === undefined ? {} : { error: problem }),
          ...(log === undefined ? {} : { log }),
          ...(notice === undefined ? {} : { notice }),
          ...(summary === undefined ? {} : { summary }),
        });
      };
      let state: PoolState = "running";
      const workerPool = startWorkers(workers, jobOf(experiment, target));
      const pool = runPool({
        evaluators: workerPool.evaluators,
        events: {
          onRecord: (record) => {
            records.push(record);
            frame.current ??= requestAnimationFrame(() => {
              redraw(state);
            });
          },
          onState: (next, error) => {
            state = next;
            if (next === "done" || next === "failed" || next === "cancelled") {
              workerPool.terminate();
            }
            redraw(next, error?.message);
          },
        },
        queued,
        search,
      });
      running.current = { pool, search, workers: workerPool };
    },
    [stop, target],
  );

  return {
    cancel: () => running.current?.pool.cancel(),
    pause: () => running.current?.pool.pause(),
    resume: () => running.current?.pool.resume(),
    start,
    view,
  };
}

/** Where a sensitivity analysis is. */
export type AnalysisView =
  | { readonly status: "idle" }
  | {
      readonly status: "running";
      readonly done: number;
      readonly total: number;
      /** The experiment analysed, which the form may since have changed. */
      readonly experiment: Experiment;
    }
  | { readonly status: "done"; readonly outcome: AnalysisOutcome; readonly metric: string }
  | {
      /** A shard of the analysis has run: its records, which merging with the other shards' turns into the indices. */
      readonly status: "shard";
      readonly records: readonly EvaluationRecord[];
      readonly experiment: Experiment;
    }
  | { readonly status: "failed"; readonly error: string };

/**
 * Performs runs on evaluators, each taking the next run as it becomes free, and collects the records in any order.
 * @param evaluators - The evaluators.
 * @param runs - The runs.
 * @param progress - Called after each record with the number done.
 * @returns Every record.
 */
export async function performAll(
  evaluators: readonly Evaluator[],
  runs: readonly RunRequest[],
  progress: (done: number) => void,
): Promise<EvaluationRecord[]> {
  const queue = [...runs];
  const records: EvaluationRecord[] = [];
  const work = async (evaluator: Evaluator): Promise<void> => {
    const run = queue.shift();
    if (run === undefined) {
      return;
    }
    records.push(await evaluator.evaluate(run));
    progress(records.length);
    await work(evaluator);
  };
  await Promise.all(evaluators.map(work));

  return records;
}

/**
 * Runs an experiment's sensitivity analysis (Morris or Sobol) over its varied parameters on a pool of module workers.
 * @param initial - The analysis as its page last showed it, when the page is opened again, or `undefined` for none yet.
 * @param target - The model of the page's experiments, which never changes while the page is open.
 * @returns The analysis's state, a function that runs it, and one that abandons it.
 */
export function useSensitivity(
  initial: AnalysisView | undefined,
  target: Target,
): {
  readonly view: AnalysisView;
  readonly analyse: (experiment: Experiment, workers: number) => void;
  /** Merges the logs of the shards of the experiment's analysis into its indices. */
  readonly merge: (experiment: Experiment, logs: readonly (readonly EvaluationRecord[])[]) => void;
  readonly cancel: () => void;
} {
  const [view, setView] = useState<AnalysisView>(initial ?? { status: "idle" });
  const pool = useRef<WorkerPool | undefined>(undefined);
  const cancel = useCallback((): void => {
    pool.current?.terminate();
    pool.current = undefined;
    setView({ status: "idle" });
  }, []);
  useEffect(
    () => () => {
      pool.current?.terminate();
    },
    [],
  );

  const analyse = useCallback(
    (experiment: Experiment, workers: number): void => {
      pool.current?.terminate();
      const { metric } = experiment.sensitivity;
      let analysis: ReturnType<typeof createAnalysis>;
      try {
        analysis = createAnalysis(analysisOptions(experiment, target));
      } catch (error) {
        setView({ error: message(error), status: "failed" });

        return;
      }
      const started = startWorkers(workers, jobOf(experiment, target));
      pool.current = started;
      const total = analysis.runs.length;
      setView({ done: 0, experiment, status: "running", total });
      performAll(started.evaluators, analysis.runs, (done) => {
        if (pool.current === started) {
          setView({ done, experiment, status: "running", total });
        }
      })
        .then((records) => {
          if (pool.current !== started) {
            return;
          }
          const ordered = records.toSorted(
            (a, b) => a.candidate.id - b.candidate.id || a.replicate - b.replicate,
          );
          if (experiment.shard.count > 1) {
            setView({ experiment, records: ordered, status: "shard" });
          } else {
            setView({ metric, outcome: analysis.finish(ordered), status: "done" });
          }
        })
        .catch((error: unknown) => {
          if (pool.current === started) {
            setView({ error: message(error), status: "failed" });
          }
        })
        .finally(() => {
          started.terminate();
        });
    },
    [target],
  );

  const merge = useCallback(
    (experiment: Experiment, logs: readonly (readonly EvaluationRecord[])[]): void => {
      pool.current?.terminate();
      pool.current = undefined;
      try {
        const outcome = mergeAnalysisLogs(analysisOptions(experiment, target, WHOLE), logs);
        setView({ metric: experiment.sensitivity.metric, outcome, status: "done" });
      } catch (error) {
        setView({ error: message(error), status: "failed" });
      }
    },
    [target],
  );

  return { analyse, cancel, merge, view };
}
