import type { EvaluationRecord, RunRequest, Search } from "@mearman/motes-wasm";

/** Something that performs one run of a search: a module worker in the app, an in-process function in the tests. */
export interface Evaluator {
  /** Performs a run and resolves to its record, or rejects with why it could not. */
  readonly evaluate: (run: RunRequest) => Promise<EvaluationRecord>;
}

/** Where a pool is: handing out runs, holding new runs back while those out finish, finished, stopped by the user, or stopped by an error. */
export type PoolState = "running" | "paused" | "done" | "cancelled" | "failed";

/** What a pool reports while it runs. */
export interface PoolEvents {
  /** A record was told to the search; it may complete a batch. */
  readonly onRecord: (record: EvaluationRecord) => void;
  /** The pool changed state; `error` is set when it failed. */
  readonly onState: (state: PoolState, error?: Error) => void;
}

/** The settings of a pool. */
export interface PoolOptions {
  /** The search, created by the caller and still theirs to dispose. */
  readonly search: Search;
  /** One evaluator per worker; each performs one run at a time. */
  readonly evaluators: readonly Evaluator[];
  readonly events: PoolEvents;
  /** Runs already handed out by the search and not yet performed, such as those `primeFromLog` leaves; empty for a new search. */
  readonly queued: readonly RunRequest[];
}

/** A running pool. */
export interface Pool {
  readonly state: () => PoolState;
  /** Hands out no new runs; the runs out still finish and are told. */
  readonly pause: () => void;
  /** Hands out runs again after a pause. */
  readonly resume: () => void;
  /** Stops for good: records still out are dropped, and the caller terminates the workers. */
  readonly cancel: () => void;
  /** Settles when the pool is done, cancelled or failed; it never rejects, the state says which. */
  readonly finished: Promise<PoolState>;
}

function asError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

/**
 * Drives a step search with a pool of evaluators. The main thread owns the search: it asks for the runs of the frontier, gives each idle evaluator one, and tells each record back as it arrives, in whatever order the evaluators finish. Because the engine replays its own search driver over the records it knows, the log is the sequential one whatever the number of evaluators or the order they finish in.
 * @param options - The search, the evaluators, the event handlers and any runs already handed out.
 * @returns The pool, already running.
 */
export function runPool(options: PoolOptions): Pool {
  const { evaluators, events, search } = options;
  const queue: RunRequest[] = [...options.queued];
  const idle: Evaluator[] = [...evaluators];
  let out = 0;
  let current: PoolState = "running";
  let settle: (state: PoolState) => void = () => undefined;
  const finished = new Promise<PoolState>((resolve) => {
    settle = resolve;
  });

  const enter = (next: PoolState, error?: Error): void => {
    current = next;
    events.onState(next, error);
    if (next === "done" || next === "cancelled" || next === "failed") {
      settle(next);
    }
  };
  const stopped = (): boolean =>
    current === "done" || current === "cancelled" || current === "failed";

  function pump(): void {
    if (current !== "running") {
      return;
    }
    try {
      if (queue.length === 0) {
        queue.push(...search.ask());
      }
    } catch (error) {
      enter("failed", asError(error));

      return;
    }
    for (let evaluator = idle.shift(); evaluator !== undefined; evaluator = idle.shift()) {
      const run = queue.shift();
      if (run === undefined) {
        idle.unshift(evaluator);
        break;
      }
      dispatch(evaluator, run);
    }
    if (out === 0 && queue.length === 0) {
      if (search.done) {
        enter("done");
      } else {
        enter("failed", new Error("the search handed out no runs while none were out"));
      }
    }
  }

  function dispatch(evaluator: Evaluator, run: RunRequest): void {
    out += 1;
    evaluator.evaluate(run).then(
      (record) => {
        out -= 1;
        idle.push(evaluator);
        if (stopped()) {
          return;
        }
        try {
          search.tell([record]);
        } catch (error) {
          enter("failed", asError(error));

          return;
        }
        events.onRecord(record);
        pump();
      },
      (error: unknown) => {
        out -= 1;
        if (!stopped()) {
          enter("failed", asError(error));
        }
      },
    );
  }

  events.onState("running");
  pump();

  return {
    cancel: () => {
      if (!stopped()) {
        enter("cancelled");
      }
    },
    finished,
    pause: () => {
      if (current === "running") {
        enter("paused");
      }
    },
    resume: () => {
      if (current === "paused") {
        enter("running");
        pump();
      }
    },
    state: () => current,
  };
}

/** A log read back into a search before its remaining runs are performed. */
export interface Primed {
  /** The runs the search still needs, already handed out: give them to `runPool` as `queued`. */
  readonly queued: readonly RunRequest[];
  /** The records of the log the search took. */
  readonly reused: readonly EvaluationRecord[];
  /** The records of the log the search never asked for, such as those of a larger budget. */
  readonly unused: number;
}

/** Why a log cannot resume a search. */
export class LogMismatchError extends RangeError {}

function runKey(run: RunRequest): string {
  return `${String(run.candidate.id)}/${String(run.replicate)}`;
}

/**
 * Tells a search the records an earlier run of it already holds, batch by batch, so it continues from where that run stopped and reproduces the uninterrupted log exactly. The search checks each record against the run it would have handed out, so a log of another experiment is refused rather than mixed in.
 * @param search - A new search of the experiment the log belongs to.
 * @param prior - The records of the earlier run, in any order; the records of a merged or downloaded log.
 * @returns The runs still to perform and how much of the log was used.
 * @throws LogMismatchError when a record differs from the run the search hands out.
 */
export function primeFromLog(search: Readonly<Search>, prior: readonly EvaluationRecord[]): Primed {
  const known = new Map(prior.map((record) => [runKey(record), record]));
  const queued: RunRequest[] = [];
  const reused: EvaluationRecord[] = [];
  for (let runs = search.ask(); runs.length > 0; runs = search.ask()) {
    const told: EvaluationRecord[] = [];
    for (const run of runs) {
      const record = known.get(runKey(run));
      if (record === undefined) {
        queued.push(run);
      } else {
        told.push(record);
      }
    }
    if (told.length === 0) {
      break;
    }
    try {
      search.tell(told);
    } catch (error) {
      throw new LogMismatchError(
        `The log is not one of this experiment: ${asError(error).message}. Open the experiment the log was written by, or start this one afresh.`,
      );
    }
    reused.push(...told);
  }

  return { queued, reused, unused: prior.length - reused.length };
}
