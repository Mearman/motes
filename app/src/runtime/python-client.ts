import type { DescribeResult } from "./describe-protocol.ts";
import type {
  PythonDigestRequest,
  PythonDigestResult,
  PythonRunRequest,
  PythonRunResult,
} from "./python.ts";
import { isPythonResponse } from "./python-protocol.ts";
import type { PythonRequest, PythonResponse } from "./python-protocol.ts";

/** Runs Python models in a worker of its own. */
export interface PythonClient {
  /**
   * Runs a model, starting Pyodide and installing the motes engine on first use; the page stays responsive while it loads and runs.
   * @param request - The model's source, the seed and the ticks.
   * @returns The world's tick and snapshot, the exception the model raised, or why Python did not run.
   */
  readonly run: (request: PythonRunRequest) => Promise<PythonRunResult>;
  /**
   * Reads the definition of a model written with the model API, starting Pyodide on first use as a run does.
   * @param source - The model's source.
   * @returns The definition, or why the model gave none.
   */
  readonly describe: (source: string) => Promise<DescribeResult>;
  /**
   * The digest of a model's world at a tick, starting Pyodide on first use as a run does.
   * @param request - The model's source, the seed, the values and the tick.
   * @returns The digest, the exception the model raised, or why Python did not run.
   */
  readonly digest: (request: PythonDigestRequest) => Promise<PythonDigestResult>;
  /** Ends the worker; a later run starts another. */
  readonly stop: () => void;
}

/** A request as the client's callers give it, before it is numbered. */
type Asked =
  | (PythonDigestRequest & { readonly type: "digest" })
  | (PythonRunRequest & { readonly type: "run" })
  | { readonly source: string; readonly type: "describe" };

/**
 * A runner of Python models in a worker of its own, so the models it runs share no Python state (an imported module, a patched function) with those of another.
 * @returns The client.
 */
export function createPythonClient(): PythonClient {
  let worker: Worker | undefined;
  let next = 0;
  const pending = new Map<number, (result: PythonResponse["result"]) => void>();

  function started(): Worker {
    if (worker === undefined) {
      const created = new Worker(new URL("../worker/python.worker.ts", import.meta.url), {
        type: "module",
      });
      created.addEventListener("message", (event: MessageEvent<unknown>) => {
        const response = event.data;
        if (isPythonResponse(response)) {
          pending.get(response.id)?.(response.result);
          pending.delete(response.id);
        }
      });
      // A worker whose script or one of its imports does not load, as after the site is updated under an open page, reports only an error event and never answers: every run waiting on it fails, and the next run starts a new worker.
      created.addEventListener("error", (event) => {
        const message =
          event instanceof ErrorEvent && event.message !== "" ? `: ${event.message}` : "";
        created.terminate();
        worker = undefined;
        const waiting = [...pending.values()];
        pending.clear();
        for (const resolve of waiting) {
          resolve({
            line: undefined,
            message: `Python stopped${message}. Reloading the page fetches it again.`,
            type: "failed",
          });
        }
      });
      worker = created;
    }

    return worker;
  }

  async function ask(request: Asked): Promise<PythonResponse["result"]> {
    next += 1;
    const id = next;

    return new Promise((resolve) => {
      pending.set(id, resolve);
      const message: PythonRequest = { ...request, id };
      started().postMessage(message);
    });
  }

  return {
    describe: async (source) => {
      const result = await ask({ source, type: "describe" });
      if (result.type === "described" || result.type === "failed") {
        return result;
      }
      throw new TypeError(`the Python worker answered a description with ${result.type}`);
    },
    digest: async (request) => {
      const result = await ask({ ...request, type: "digest" });
      if (result.type === "digested" || result.type === "failed") {
        return result;
      }
      throw new TypeError(`the Python worker answered a digest with ${result.type}`);
    },
    run: async (request) => {
      const result = await ask({ ...request, type: "run" });
      if (result.type === "ran" || result.type === "failed") {
        return result;
      }
      throw new TypeError(`the Python worker answered a run with ${result.type}`);
    },
    stop: () => {
      worker?.terminate();
      worker = undefined;
      const waiting = [...pending.values()];
      pending.clear();
      for (const resolve of waiting) {
        resolve({ line: undefined, message: "Python was stopped.", type: "failed" });
      }
    },
  };
}

/** The runner of the models the editor shows, shared by every page that shows one. */
const shared = createPythonClient();

/**
 * Runs a Python model in the worker the editor's models share (`createPythonClient`).
 * @param request - The model's source, the seed and the ticks.
 * @returns The world's tick and snapshot, the exception the model raised, or why Python did not run.
 */
export async function runPythonModel(request: PythonRunRequest): Promise<PythonRunResult> {
  return shared.run(request);
}

/**
 * The digest of a Python model's world at a tick, in the worker the editor's models share (`createPythonClient`).
 * @param request - The model's source, the seed, the values and the tick.
 * @returns The digest, the exception the model raised, or why Python did not run.
 */
export async function digestPythonModel(request: PythonDigestRequest): Promise<PythonDigestResult> {
  return shared.digest(request);
}
