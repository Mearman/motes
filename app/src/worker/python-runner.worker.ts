import { loadPyodide } from "pyodide";
import type { WorkerResponse } from "@mearman/motes/web";
import { contain } from "../runtime/contain.ts";
import { createPythonPrograms } from "../runtime/python-program.ts";
import { pythonIndexUrl, pythonWheelUrl } from "../runtime/python-files.ts";
import { expectFailedDownloads, pythonStartFailure } from "../runtime/python-start.ts";
import { requestIdOf } from "../runtime/request-id.ts";
import { RUNNER_STARTED } from "../runtime/runner-started.ts";

expectFailedDownloads(self);

function post(response: WorkerResponse, transfer: readonly Transferable[]): void {
  self.postMessage(response, { transfer: [...transfer] });
}

let serving: Promise<(data: unknown) => void> | undefined;

/**
 * Starts Pyodide with the motes engine, and the runner that draws the worlds its models build.
 * @returns Takes one request, as the runner of TypeScript models does.
 */
async function started(): Promise<(data: unknown) => void> {
  const starting = (serving ??= (async () => {
    // The runner's module instantiates the WebAssembly engine as it loads, so it is imported once the listener below is in place.
    const [{ serveRunner }, pyodide] = await Promise.all([
      import("./serve-runner.ts"),
      loadPyodide({ indexURL: pythonIndexUrl() }),
    ]);
    await pyodide.loadPackage(pythonWheelUrl());
    const load = createPythonPrograms(pyodide);
    // Both engines are loaded; the models run next may be a link's code, which `import js` would otherwise give the site's storage and the network.
    contain(globalThis);
    self.postMessage(RUNNER_STARTED);

    return serveRunner(post, { load: (source) => load(source).build });
  })());
  // A start that failed, such as a download cut off while offline, is not kept: the next request tries again.
  void starting.catch(() => {
    if (serving === starting) {
      serving = undefined;
    }
  });

  return starting;
}

self.addEventListener("message", (event: MessageEvent<unknown>) => {
  void started().then(
    (receive) => {
      receive(event.data);
    },
    (error: unknown) => {
      post(
        {
          message: pythonStartFailure(error),
          type: "error",
        },
        [],
      );
      post({ id: requestIdOf(event.data), type: "answered" }, []);
    },
  );
});
