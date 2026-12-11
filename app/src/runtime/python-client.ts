import type { PythonRunRequest, PythonRunResult } from "./python.ts";
import { isPythonResponse } from "./python-protocol.ts";

let worker: Worker | undefined;
let next = 0;
const pending = new Map<number, (result: PythonRunResult) => void>();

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
    worker = created;
  }

  return worker;
}

/**
 * Runs a Python model in a worker, starting Pyodide and installing the motes engine on first use; the page stays responsive while it loads and runs.
 * @param request - The model's source, the seed and the ticks.
 * @returns The world's tick and snapshot, or the exception the model raised.
 */
export async function runPythonModel(request: PythonRunRequest): Promise<PythonRunResult> {
  next += 1;
  const id = next;

  return new Promise((resolve) => {
    pending.set(id, resolve);
    started().postMessage({ ...request, id });
  });
}
