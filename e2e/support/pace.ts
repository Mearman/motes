import { Worker } from "node:worker_threads";

/** Counts the beats of a piece of work that is always the same, so a wait can be bounded by them. */
export interface Beats {
  /**
   * How many beats have passed.
   * @returns The count so far.
   */
  readonly count: () => number;
  /**
   * Calls a listener after beats have passed, and another once no more will, which it does at once when they have already ended.
   * @param passed - What to call after beats have passed.
   * @param ended - What to call with the reason no more will pass, since a wait bounded by them would otherwise never end.
   * @returns What stops the calls.
   */
  readonly subscribe: (passed: () => void, ended: (reason: Error) => void) => () => void;
}

/** Beats made by a thread, which runs until it is stopped. */
export interface RunningBeats extends Beats {
  /** Ends the thread. */
  readonly stop: () => Promise<void>;
}

/** What one wait took of what it was allowed, in beats. */
export interface Spent {
  readonly allowed: number;
  readonly beats: number;
  readonly what: string;
}

/**
 * Starts a thread that does the reference work over and over (`reference-work.ts`), one beat a piece. The thread shares the machine with the checks and with whatever else runs there, so a beat takes longer as they do, and it goes on whatever becomes of the page. A thread that fails or ends before it is stopped ends the beats.
 * @param script - What the thread runs.
 * @returns The beats.
 */
export function startBeats(script = new URL("reference-work.ts", import.meta.url)): RunningBeats {
  const shared = new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT);
  const counter = new Int32Array(shared);
  const thread = new Worker(script, { workerData: shared });
  const listeners = new Set<(reason: Error) => void>();
  let ending: Error | undefined;
  const end = (cause: unknown): void => {
    ending ??= new Error("the reference work ended, so nothing bounds the waits", { cause });
    for (const listener of listeners) {
      listener(ending);
    }
  };
  thread.on("error", end);
  thread.on("exit", end);

  return {
    count: () => Atomics.load(counter, 0),
    stop: async () => {
      await thread.terminate();
    },
    subscribe: (passed, ended) => {
      thread.on("message", passed);
      listeners.add(ended);
      if (ending !== undefined) {
        ended(ending);
      }

      return () => {
        thread.off("message", passed);
        listeners.delete(ended);
      };
    },
  };
}

/** Bounds waits by the beats that pass on the same machine in the meantime and not by the time, so a busy machine gives a wait as much of itself as an idle one does, and a wait for something that never comes still ends. */
export class Pace {
  readonly #beats: Beats;

  readonly #spent: Spent[] = [];

  /**
   * Makes a pace.
   * @param beats - What to count.
   */
  constructor(beats: Beats) {
    this.#beats = beats;
  }

  /**
   * What each finished wait took, in the order they ended, which is what the allowances are set from.
   * @returns The waits.
   */
  spent(): readonly Spent[] {
    return [...this.#spent];
  }

  /**
   * Does some work, failing once more beats pass than it is allowed.
   * @param what - What the work is, for the failure.
   * @param allowed - The beats it may take.
   * @param work - The work. It should have no limit of its own on time, which would fail it on a busy machine.
   * @returns What the work returned.
   * @throws When the work throws, when it outlasts its allowance, or when the beats end.
   */
  async within<T>(what: string, allowed: number, work: () => Promise<T>): Promise<T> {
    const from = this.#beats.count();
    let unsubscribe: (() => void) | undefined;
    const outlasted = new Promise<never>((_resolve, reject) => {
      unsubscribe = this.#beats.subscribe(() => {
        const beats = this.#beats.count() - from;
        if (beats > allowed) {
          reject(
            new Error(
              `${what} did not finish in ${String(allowed)} beats of the reference work, so it hangs and is not only slowed by the machine`,
            ),
          );
        }
      }, reject);
    });
    try {
      return await Promise.race([work(), outlasted]);
    } finally {
      unsubscribe?.();
      this.#spent.push({ allowed, beats: this.#beats.count() - from, what });
    }
  }
}
