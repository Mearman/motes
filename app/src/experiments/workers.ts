import type { EvaluationRecord, SearchOptions } from "@mearman/motes-wasm";
import type { Evaluator } from "./pool.ts";
import type { EvaluatedMessage, EvaluateMessage, StartedMessage } from "./protocol.ts";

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
 * Starts a module worker and settles once it says its engine has loaded or failed to.
 * @returns The worker and when it started.
 */
function startWorker(): { readonly worker: Worker; readonly started: Promise<void> } {
  const worker = new Worker(new URL("evaluate.worker.ts", import.meta.url), { type: "module" });
  const started = new Promise<void>((resolve) => {
    const listener = (event: MessageEvent<EvaluatedMessage | StartedMessage>): void => {
      if (event.data.kind === "started") {
        worker.removeEventListener("message", listener);
        resolve();
      }
    };
    worker.addEventListener("message", listener);
    // A worker whose script does not load never says it started; the next one starts anyway and this one's runs fail through its error event.
    worker.addEventListener("error", () => {
      resolve();
    });
  });

  return { started, worker };
}

/**
 * Starts module workers, each performing one run at a time with `evaluateRun` on its own copy of the WebAssembly engine. They start one after another, each once the one before has its engine: WebKit fails to serve one file to several workers at once from its service worker's caches, which stalled a search offline, and the engine comes from the browser's caches quickly enough that the stagger costs little. Runs sent to a worker not yet started wait for it.
 * @param count - How many workers.
 * @param options - The search whose runs they perform; sent with every run.
 * @returns The evaluators and a way to stop them.
 */
export function startWorkers(count: number, options: SearchOptions): WorkerPool {
  const workers: Worker[] = [];
  let stopped = false;
  let previous: Promise<void> = Promise.resolve();
  const evaluators = Array.from({ length: count }, (): Evaluator => {
    const ready = previous.then(() => {
      if (stopped) {
        return undefined;
      }
      const { started, worker } = startWorker();
      workers.push(worker);

      return { started, worker };
    });
    previous = ready.then(async (started) => started?.started);
    let next = 0;
    const waiting = new Map<
      number,
      { resolve: (record: EvaluationRecord) => void; reject: (error: Error) => void }
    >();
    void ready.then((started) => {
      const worker = started?.worker;
      worker?.addEventListener(
        "message",
        (event: MessageEvent<EvaluatedMessage | StartedMessage>) => {
          const answer = event.data;
          if (answer.kind === "started") {
            return;
          }
          const pending = waiting.get(answer.id);
          waiting.delete(answer.id);
          if (answer.kind === "record") {
            pending?.resolve(answer.record);
          } else {
            pending?.reject(new RangeError(answer.message));
          }
        },
      );
      worker?.addEventListener("error", (event) => {
        for (const pending of waiting.values()) {
          pending.reject(new Error(`a worker failed: ${event.message}`));
        }
        waiting.clear();
      });
    });

    return {
      evaluate: async (run) =>
        new Promise((resolve, reject) => {
          next += 1;
          const id = next;
          waiting.set(id, { reject, resolve });
          const message: EvaluateMessage = { id, options, run };
          void ready.then((started) => {
            started?.worker.postMessage(message);
          });
        }),
    };
  });

  return {
    evaluators,
    terminate: () => {
      stopped = true;
      for (const worker of workers) {
        worker.terminate();
      }
    },
  };
}
