import type { EvaluationRecord, SearchOptions } from "@mearman/motes-wasm";
import type { Evaluator } from "./pool.ts";
import type { EvaluatedMessage, EvaluateMessage } from "./protocol.ts";

/** The most workers a pool starts, whatever the machine reports: each holds its own copy of the engine. */
export const MAX_WORKERS = 16;

/**
 * The number of workers a pool starts by default: one per logical processor the browser reports, at least one and at most `MAX_WORKERS`.
 * @param reported - `navigator.hardwareConcurrency`, which a browser may round or cap.
 * @returns The worker count.
 */
export function defaultWorkerCount(reported: number): number {
  return Math.min(MAX_WORKERS, Math.max(1, Math.floor(reported)));
}

/** Module workers that each load the engine once and perform runs, and the means to stop them all. */
export interface WorkerPool {
  readonly evaluators: readonly Evaluator[];
  /** Terminates every worker; runs still out never settle. */
  readonly terminate: () => void;
}

/**
 * Starts module workers, each performing one run at a time with `evaluateRun` on its own copy of the WebAssembly engine.
 * @param count - How many workers.
 * @param options - The search whose runs they perform; sent with every run.
 * @returns The evaluators and a way to stop them.
 */
export function startWorkers(count: number, options: SearchOptions): WorkerPool {
  const workers = Array.from(
    { length: count },
    () => new Worker(new URL("evaluate.worker.ts", import.meta.url), { type: "module" }),
  );
  const evaluators = workers.map((worker): Evaluator => {
    let next = 0;
    const waiting = new Map<
      number,
      { resolve: (record: EvaluationRecord) => void; reject: (error: Error) => void }
    >();
    worker.addEventListener("message", (event: MessageEvent<EvaluatedMessage>) => {
      const answer = event.data;
      const pending = waiting.get(answer.id);
      waiting.delete(answer.id);
      if (answer.kind === "record") {
        pending?.resolve(answer.record);
      } else {
        pending?.reject(new RangeError(answer.message));
      }
    });
    worker.addEventListener("error", (event) => {
      for (const pending of waiting.values()) {
        pending.reject(new Error(`a worker failed: ${event.message}`));
      }
      waiting.clear();
    });

    return {
      evaluate: async (run) =>
        new Promise((resolve, reject) => {
          next += 1;
          waiting.set(next, { reject, resolve });
          const message: EvaluateMessage = { id: next, options, run };
          worker.postMessage(message);
        }),
    };
  });

  return {
    evaluators,
    terminate: () => {
      for (const worker of workers) {
        worker.terminate();
      }
    },
  };
}
