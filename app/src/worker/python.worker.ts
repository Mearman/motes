import { loadPyodide } from "pyodide";
import { contain } from "../runtime/contain.ts";
import { createPythonRuntime } from "../runtime/python.ts";
import type { PythonRuntime } from "../runtime/python.ts";
import { pythonIndexUrl, pythonWheelUrl } from "../runtime/python-files.ts";
import { isPythonRequest } from "../runtime/python-protocol.ts";
import type { PythonResponse } from "../runtime/python-protocol.ts";

let runtime: Promise<PythonRuntime> | undefined;

async function started(): Promise<PythonRuntime> {
  const starting = (runtime ??= (async () => {
    const created = await createPythonRuntime(
      await loadPyodide({ indexURL: pythonIndexUrl() }),
      pythonWheelUrl(),
    );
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
      post({
        id: request.id,
        result: request.type === "run" ? loaded.run(request) : loaded.describe(request.source),
      });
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
