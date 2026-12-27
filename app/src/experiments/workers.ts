import { workerErrorDetail } from "../runtime/worker-error.ts";
import type { EvaluationRecord, RunRequest, SearchOptions } from "@mearman/motes-wasm";
import type { CodeLanguage } from "../document-editor/controller.ts";
import { searchOptions } from "./experiment.ts";
import type { Experiment } from "./experiment.ts";
import type { Evaluator } from "./pool.ts";
import { startProgramWorker } from "./program-client.ts";
import type { Program } from "./program-client.ts";
import type { ProgramAnswer, ProgramRequest, RunSettings } from "./program-runs.ts";
import type { EvaluatedMessage, EvaluateMessage, StartedMessage } from "./protocol.ts";
import type { Target } from "./target.ts";

/** The most workers a pool starts, whatever the machine reports: each holds its own copy of the engine. */
export const MAX_WORKERS = 16;
/** The most workers a pool starts for a model written in Python: each holds a Python interpreter of its own beside the engine. */
export const MAX_PYTHON_WORKERS = 4;

/**
 * The most workers a pool starts for a model.
 * @param language - The language of the program that runs it, or undefined for a registered model.
 * @returns The bound.
 */
export function workerBound(language: CodeLanguage | undefined): number {
  return language === "python" ? MAX_PYTHON_WORKERS : MAX_WORKERS;
}

/**
 * The number of workers a pool starts by default: one per logical processor the browser reports, at least one and at most the bound of the model.
 * @param reported - `navigator.hardwareConcurrency`, which a browser may round or cap.
 * @param bound - The most workers its model takes (`workerBound`).
 * @returns The worker count.
 */
export function defaultWorkerCount(reported: number, bound: number): number {
  return Math.min(bound, Math.max(1, Math.floor(reported)));
}

/** Module workers that each load the engine once and perform runs, and the means to stop them all. */
export interface WorkerPool {
  readonly evaluators: readonly Evaluator[];
  /** Terminates every worker; runs still out never settle. */
  readonly terminate: () => void;
}

/** What a pool's workers run: the runs of a registered model's search, which the engine performs, or those of a program. */
export type Job =
  | { readonly kind: "model"; readonly options: SearchOptions }
  | { readonly kind: "program"; readonly program: Program; readonly settings: RunSettings };

/**
 * What the workers run for an experiment, its search and its sensitivity analysis alike.
 * @param experiment - The experiment.
 * @param target - Its model.
 * @returns The job.
 */
export function jobOf(experiment: Experiment, target: Pick<Target, "parameters" | "program">): Job {
  return target.program === undefined
    ? { kind: "model", options: searchOptions(experiment, target) }
    : {
        kind: "program",
        program: target.program,
        settings: {
          observe: experiment.observe,
          ticks: experiment.ticks,
          values: experiment.values,
        },
      };
}

/**
 * The message that sends a run to a worker of a job.
 * @param job - The job.
 * @param id - The number to match the answer by.
 * @param run - The run.
 * @returns The message.
 */
function runMessage(job: Job, id: number, run: RunRequest): EvaluateMessage | ProgramRequest {
  return job.kind === "model"
    ? { id, options: job.options, run }
    : { id, kind: "run", run, settings: job.settings, source: job.program.source };
}

/** What a worker of either kind of job says to its pool. */
type WorkerMessage = EvaluatedMessage | ProgramAnswer | StartedMessage;

/**
 * Starts a module worker and settles once it says its engine has loaded or failed to.
 * @param job - What it is to run.
 * @returns The worker and when it started.
 */
function startWorker(job: Job): { readonly worker: Worker; readonly started: Promise<void> } {
  const worker =
    job.kind === "model"
      ? new Worker(new URL("evaluate.worker.ts", import.meta.url), { type: "module" })
      : startProgramWorker(job.program.language);
  const started = new Promise<void>((resolve) => {
    const listener = (event: MessageEvent<WorkerMessage>): void => {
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
 * Starts module workers, each performing one run at a time on its own copy of the WebAssembly engine. They start one after another, each once the one before has its engine: WebKit fails to serve one file to several workers at once from its service worker's caches, which stalled a search offline, and the engine comes from the browser's caches quickly enough that the stagger costs little. Runs sent to a worker not yet started wait for it.
 * @param count - How many workers.
 * @param job - What they run; sent with every run.
 * @returns The evaluators and a way to stop them.
 */
export function startWorkers(count: number, job: Job): WorkerPool {
  const workers: Worker[] = [];
  let stopped = false;
  let previous: Promise<void> = Promise.resolve();
  const evaluators = Array.from({ length: count }, (): Evaluator => {
    const ready = previous.then(() => {
      if (stopped) {
        return undefined;
      }
      const { started, worker } = startWorker(job);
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
      worker?.addEventListener("message", (event: MessageEvent<WorkerMessage>) => {
        const answer = event.data;
        if (answer.kind === "started") {
          return;
        }
        const pending = waiting.get(answer.id);
        waiting.delete(answer.id);
        if (answer.kind === "record") {
          pending?.resolve(answer.record);
        } else if (answer.kind === "error") {
          pending?.reject(new RangeError(answer.message));
        }
      });
      worker?.addEventListener("error", (event) => {
        for (const pending of waiting.values()) {
          pending.reject(new Error(`a worker failed${workerErrorDetail(event)}`));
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
          void ready.then((started) => {
            started?.worker.postMessage(runMessage(job, id, run));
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
