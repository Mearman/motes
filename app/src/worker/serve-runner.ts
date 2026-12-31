import { parseRequest, transferablesOf } from "@mearman/motes/web";
import type { WorkerRequest, WorkerResponse } from "@mearman/motes/web";
import { createRunner } from "../runner.ts";
import type { LoadBuild } from "../runner.ts";
import { requestIdOf } from "../runtime/request-id.ts";

/**
 * Serves the runner's requests: each message is parsed as a request and handled, a request that fails says its error, and every request is answered by its number once the runner has finished with it.
 * @param post - Sends a response with the buffers it transfers.
 * @param load - Loads a program in place of a registered model; TypeScript unless given.
 * @param now - The clock a long move to a tick is cut into slices by, in milliseconds; `performance.now` unless given.
 * @returns The handler of one message's data.
 */
export function serveRunner(
  post: (response: WorkerResponse, transfer: readonly Transferable[]) => void,
  load?: LoadBuild,
  now: () => number = () => performance.now(),
): (data: unknown) => void {
  const respond = (response: WorkerResponse): void => {
    post(response, transferablesOf(response));
  };
  const handle = createRunner(respond, load, now);

  return (data) => {
    const id = requestIdOf(data);
    const answered = (): void => {
      respond({ id, type: "answered" });
    };
    let request: WorkerRequest;
    try {
      request = parseRequest(data);
    } catch (error) {
      respond({ message: error instanceof Error ? error.message : String(error), type: "error" });
      answered();

      return;
    }
    handle(request, answered);
  };
}
