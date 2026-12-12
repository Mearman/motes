import { parseRequest, transferablesOf } from "@mearman/motes/web";
import type { WorkerResponse } from "@mearman/motes/web";
import { createRunner } from "../runner.ts";

/**
 * Serves the runner's requests: each message is parsed as a request and handled, and a request that fails is answered with its error.
 * @param post - Sends a response with the buffers it transfers.
 * @returns The handler of one message's data.
 */
export function serveRunner(
  post: (response: WorkerResponse, transfer: readonly Transferable[]) => void,
): (data: unknown) => void {
  const respond = (response: WorkerResponse): void => {
    post(response, transferablesOf(response));
  };
  const handle = createRunner(respond);

  return (data) => {
    try {
      handle(parseRequest(data));
    } catch (error) {
      respond({ message: error instanceof Error ? error.message : String(error), type: "error" });
    }
  };
}
