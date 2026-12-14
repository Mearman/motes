// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

/** Stand-ins for the Python worker, each failing to load as a module script whose file is gone does. */
const created: FailingWorker[] = [];

/** A worker whose script does not load: it reports an error event and never answers. */
class FailingWorker extends EventTarget {
  terminated = false;

  /** Records the stand-in, then fails as a missing script does, after the caller has listened. */
  constructor() {
    super();
    created.push(this);
    queueMicrotask(() => {
      this.dispatchEvent(new Event("error"));
    });
  }

  /** Takes a request, which a worker that did not load never answers. */
  postMessage(): void {
    // A worker that did not load drops every request.
  }

  /** Stops the worker. */
  terminate(): void {
    this.terminated = true;
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
  created.length = 0;
});

describe("running a Python model", () => {
  it("fails a run whose worker does not load, then starts a new worker for the next run", async () => {
    vi.stubGlobal("Worker", FailingWorker);
    const { runPythonModel } = await import("../src/runtime/python-client.ts");
    const request = { seed: 1, source: "", ticks: 1 };
    await expect(runPythonModel(request)).resolves.toMatchObject({
      line: undefined,
      type: "failed",
    });
    expect(created[0]?.terminated).toBe(true);
    await expect(runPythonModel(request)).resolves.toMatchObject({ type: "failed" });
    expect(created).toHaveLength(2);
  });
});
