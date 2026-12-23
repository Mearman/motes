import { parseRequest, transferablesOf } from "@mearman/motes/web";
import type { WorkerResponse } from "@mearman/motes/web";
import { createRunner } from "../runner.ts";
import type { LoadBuild } from "../runner.ts";

/**
 * Serves the runner's requests: each message is parsed as a request and handled, and a request that fails is answered with its error.
 * @param post - Sends a response with the buffers it transfers.
 * @param load - Loads a program in place of a registered model; TypeScript unless given.
 * @returns The handler of one message's data.
 */
export function serveRunner(
  post: (response: WorkerResponse, transfer: readonly Transferable[]) => void,
  load?: LoadBuild,
): (data: unknown) => void {
  const respond = (response: WorkerResponse): void => {
    post(response, transferablesOf(response));
  };
  const handle = createRunner(respond, load);

  return (data) => {
    try {
      handle(parseRequest(data));
    } catch (error) {
      respond({ message: error instanceof Error ? error.message : String(error), type: "error" });
    }
  };
}
