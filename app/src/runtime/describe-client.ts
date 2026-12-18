import { isDescribeResponse } from "./describe-protocol.ts";
import type { DescribeResult } from "./describe-protocol.ts";

/**
 * Describes a model written as TypeScript in a worker of its own, which is ended once it answers: the code runs off the page, and each description loads the code afresh.
 * @param source - The program.
 * @returns Its definition, or why it did not load or build.
 */
export async function describeInWorker(source: string): Promise<DescribeResult> {
  const worker = new Worker(new URL("../worker/describe.worker.ts", import.meta.url), {
    type: "module",
  });

  return new Promise<DescribeResult>((resolve) => {
    const finish = (result: DescribeResult): void => {
      worker.terminate();
      resolve(result);
    };
    worker.addEventListener("message", (event: MessageEvent<unknown>) => {
      const response = event.data;
      if (isDescribeResponse(response)) {
        finish(response.result);
      }
    });
    // A worker whose script or one of its imports does not load, as after the site is updated under an open page, reports only an error event and never answers.
    worker.addEventListener("error", (event) => {
      const detail =
        event instanceof ErrorEvent && event.message !== "" ? `: ${event.message}` : "";
      finish({
        message: `The code did not load${detail}. Reloading the page fetches it again.`,
        type: "failed",
      });
    });
    worker.postMessage({ id: 0, source });
  });
}
