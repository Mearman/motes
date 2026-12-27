import { loadPyodide } from "pyodide";
import { contain } from "../runtime/contain.ts";
import type { PythonRuntime } from "../runtime/python.ts";
import { pythonIndexUrl, pythonWheelUrl } from "../runtime/python-files.ts";
import { expectFailedDownloads, pythonStartFailure } from "../runtime/python-start.ts";
import { isPythonRequest } from "../runtime/python-protocol.ts";
import type { PythonRequest, PythonResponse } from "../runtime/python-protocol.ts";

expectFailedDownloads(self);

let runtime: Promise<PythonRuntime> | undefined;

async function started(): Promise<PythonRuntime> {
  const starting = (runtime ??= (async () => {
    // The engine instantiates its WebAssembly as it loads, so the runtime that uses it is imported once the listener below is in place.
    const [{ createPythonRuntime }, pyodide] = await Promise.all([
      import("../runtime/python.ts"),
      loadPyodide({ indexURL: pythonIndexUrl() }),
    ]);
    const created = await createPythonRuntime(pyodide, pythonWheelUrl());
    // Pyodide and the engine are loaded; the models run next may be a link's code, which `import js` would otherwise give the site's storage and the network.
    contain(globalThis);

    return created;
  })());
  // A start that failed, such as a download cut off while offline, is not kept: the next run tries again.
  void starting.catch(() => {
    if (runtime === starting) {
      runtime = undefined;
    }
  });

  return starting;
}

/**
 * Answers a request on the engine.
 * @param loaded - The runtime.
 * @param request - The request.
 * @returns The result.
 */
function answer(loaded: PythonRuntime, request: PythonRequest): PythonResponse["result"] {
  switch (request.type) {
    case "describe":
      return loaded.describe(request.source);
    case "digest":
      return loaded.digest(request);
    case "run":
      return loaded.run(request);
    default:
      throw new Error(`Unknown request ${JSON.stringify(request satisfies never)}`);
  }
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
      post({ id: request.id, result: answer(loaded, request) });
    },
    (error: unknown) => {
      post({
        id: request.id,
        result: {
          line: undefined,
          message: pythonStartFailure(error),
          type: "failed",
        },
      });
    },
  );
});
