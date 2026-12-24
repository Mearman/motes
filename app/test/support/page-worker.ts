import type { WorkerResponse } from "@mearman/motes/web";
import { serveRunner } from "../../src/worker/serve-runner.ts";

/** Stands in for the worker a model runs in, which a test's document has none of: the same runner, in the page itself. */
export class PageWorker extends EventTarget {
  private readonly receive = serveRunner((response: WorkerResponse) => {
    this.dispatchEvent(new MessageEvent("message", { data: response }));
  });

  /**
   * Gives the runner a request.
   * @param data - The request.
   */
  public postMessage(data: unknown): void {
    this.receive(data);
  }

  /** Ends nothing: the runner goes with the page. */
  public terminate(): void {
    // Nothing runs apart from the page.
  }
}
