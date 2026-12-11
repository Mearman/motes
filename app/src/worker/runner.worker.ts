import { parseRequest, transferablesOf } from "@mearman/motes/web";
import { createRunner } from "../runner.ts";
import type { WorkerResponse } from "@mearman/motes/web";

function post(response: WorkerResponse): void {
  self.postMessage(response, { transfer: transferablesOf(response) });
}

const handle = createRunner(post);

self.addEventListener("message", (event: MessageEvent<unknown>) => {
  try {
    handle(parseRequest(event.data));
  } catch (error) {
    post({ message: error instanceof Error ? error.message : String(error), type: "error" });
  }
});
