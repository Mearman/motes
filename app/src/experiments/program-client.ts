import type { ModelDefinition, Values } from "@mearman/motes-wasm";
import type { CodeLanguage } from "../document-editor/controller.ts";
import { workerErrorDetail } from "../runtime/worker-error.ts";
import type { Opening, ProgramAnswer, ProgramRequest } from "./program-runs.ts";
import type { StartedMessage } from "./protocol.ts";

/** A model as the program the page's workers run it as. */
export interface Program {
  readonly language: CodeLanguage;
  readonly source: string;
}

/**
 * Starts a worker that runs programs of a language, which has the engine and none of the site's storage or the browser's network calls.
 * @param language - The language.
 * @returns The worker.
 */
export function startProgramWorker(language: CodeLanguage): Worker {
  return language === "python"
    ? new Worker(new URL("evaluate-python.worker.ts", import.meta.url), { type: "module" })
    : new Worker(new URL("evaluate-typescript.worker.ts", import.meta.url), { type: "module" });
}

/** A worker that stopped, or whose script did not load, before it answered: another worker may answer. */
export class ModelWorkerError extends Error {}

/** Reads a program's worlds in a worker of its own, off the page: what an experiment page asks of a model besides its runs. */
export interface ProgramReader {
  /** The program's definition. */
  readonly describe: () => Promise<ModelDefinition>;
  /** What the world of the values and the seed says of itself as it is built. */
  readonly open: (values: Values, seed: number) => Promise<Opening>;
  /** Ends the worker for a page that is left: what it was asked never settles, and a later question starts another. */
  readonly close: () => void;
}

/** What a question adds to the program it is asked of. */
type Question =
  | { readonly kind: "describe" }
  | { readonly kind: "open"; readonly seed: number; readonly values: Values };

/**
 * Creates the reader of a program, whose worker starts at the first question.
 * @param program - The program.
 * @returns The reader.
 */
export function createProgramReader(program: Program): ProgramReader {
  let worker: Worker | undefined;
  let next = 0;
  const waiting = new Map<
    number,
    { readonly reject: (error: Error) => void; readonly resolve: (answer: ProgramAnswer) => void }
  >();
  const close = (): void => {
    worker?.terminate();
    worker = undefined;
    waiting.clear();
  };
  const started = (): Worker => {
    if (worker === undefined) {
      const created = startProgramWorker(program.language);
      created.addEventListener("message", (event: MessageEvent<ProgramAnswer | StartedMessage>) => {
        const answer = event.data;
        if (answer.kind !== "started") {
          waiting.get(answer.id)?.resolve(answer);
          waiting.delete(answer.id);
        }
      });
      created.addEventListener("error", (event) => {
        // A script that does not load reports an event without a message.
        const detail = workerErrorDetail(event);
        const refused = [...waiting.values()];
        close();
        for (const { reject } of refused) {
          reject(
            new ModelWorkerError(
              `The model's worker failed${detail}. Reloading the page fetches it again.`,
            ),
          );
        }
      });
      worker = created;
    }

    return worker;
  };
  const ask = async (question: Question): Promise<ProgramAnswer> => {
    next += 1;
    const id = next;
    const request: ProgramRequest = { ...question, id, source: program.source };

    return new Promise((resolve, reject) => {
      waiting.set(id, { reject, resolve });
      started().postMessage(request);
    });
  };
  /** The answer when it is not of the kind asked for: the error it holds. */
  const refusal = (answer: ProgramAnswer): Error =>
    new RangeError(
      answer.kind === "error" ? answer.message : `the worker answered with a ${answer.kind}`,
    );

  return {
    close,
    describe: async () => {
      const answer = await ask({ kind: "describe" });
      if (answer.kind !== "definition") {
        throw refusal(answer);
      }

      return answer.definition;
    },
    open: async (values, seed) => {
      const answer = await ask({ kind: "open", seed, values });
      if (answer.kind !== "opening") {
        throw refusal(answer);
      }

      return answer.opening;
    },
  };
}
