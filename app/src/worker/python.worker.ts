import { loadPyodide } from "pyodide";
import { createPythonRuntime } from "../runtime/python.ts";
import type { PythonRuntime } from "../runtime/python.ts";
import { isPythonRequest } from "../runtime/python-protocol.ts";
import type { PythonResponse } from "../runtime/python-protocol.ts";

/** Where the build serves Pyodide and the motes wheel: copied there from their packages by the app's build, and cached for offline use by the service worker on first use. */
const INDEX_URL = new URL(`${import.meta.env.BASE_URL}pyodide/`, self.location.origin).href;

let runtime: Promise<PythonRuntime> | undefined;

async function started(): Promise<PythonRuntime> {
  const starting = (runtime ??= (async () =>
    createPythonRuntime(
      await loadPyodide({ indexURL: INDEX_URL }),
      `${INDEX_URL}${__MOTES_PYODIDE_WHEEL__}`,
    ))());
  // A start that failed, such as a download cut off while offline, is not kept: the next run tries again.
  void starting.catch(() => {
    if (runtime === starting) {
      runtime = undefined;
    }
  });

  return starting;
}

function post(response: PythonResponse): void {
  self.postMessage(response);
}

self.addEventListener("message", (event: MessageEvent<unknown>) => {
  const request = event.data;
  if (!isPythonRequest(request)) {
    return;
  }
  void started().then(
    (loaded) => {
      post({ id: request.id, result: loaded.run(request) });
    },
    (error: unknown) => {
      post({
        id: request.id,
        result: {
          line: undefined,
          message: `Python did not start: ${error instanceof Error ? error.message : String(error)}`,
          type: "failed",
        },
      });
    },
  );
});
