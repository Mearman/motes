import type { LoadedProgram } from "../runtime/printed-model.ts";
import type { ProgramAnswer, ProgramRequest } from "./program-runs.ts";
import type { StartedMessage } from "./protocol.ts";

/** What a worker that runs programs has once it has started: the engine's side of the answers, and the loader of its language. */
export interface ProgramServer {
  readonly answer: (load: ProgramServer["load"], request: ProgramRequest) => Promise<ProgramAnswer>;
  readonly load: (source: string) => LoadedProgram | Promise<LoadedProgram>;
}

/**
 * Serves a page's requests in a worker once its engine has loaded. The listener is registered at once, since the engine is loaded after the worker has begun to receive messages, and each request waits for the one load. The page is told when it has loaded or failed to, after which it starts the next worker.
 * @param start - Loads the engine and the loader of programs, and takes away from the worker what a program must not reach.
 */
export function servePrograms(start: () => Promise<ProgramServer>): void {
  const starting = start();
  self.addEventListener("message", (event: MessageEvent<ProgramRequest>) => {
    const request = event.data;
    void starting
      .then(async ({ answer, load }) => answer(load, request))
      .catch((error: unknown): ProgramAnswer => ({
        id: request.id,
        kind: "error",
        message: error instanceof Error ? error.message : String(error),
      }))
      .then((answer) => {
        self.postMessage(answer);
      });
  });
  void starting
    .catch(() => undefined)
    .then(() => {
      const started: StartedMessage = { kind: "started" };
      self.postMessage(started);
    });
}
