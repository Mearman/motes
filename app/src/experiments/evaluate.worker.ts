import type { EvaluatedMessage, EvaluateMessage, StartedMessage } from "./protocol.ts";

// The listener is registered before the engine loads: the package instantiates its WebAssembly with a top-level await, and a module worker that imported it statically would not yet be listening when the first runs arrive, so a browser may deliver them to no one. Each run waits for the one load instead, in the order it arrived.
const engine = import("@mearman/motes-wasm");

self.addEventListener("message", (event: MessageEvent<EvaluateMessage>) => {
  const { id, options, run } = event.data;
  void engine
    .then(({ evaluateRun }): EvaluatedMessage => ({
      id,
      kind: "record",
      record: evaluateRun(options, run),
    }))
    .catch((error: unknown): EvaluatedMessage => ({
      id,
      kind: "error",
      message: error instanceof Error ? error.message : String(error),
    }))
    .then((answer) => {
      self.postMessage(answer);
    });
});

// The pool starts its next worker only once this one has its engine, loaded or not, so no two workers fetch it at once.
void engine
  .catch(() => undefined)
  .then(() => {
    const started: StartedMessage = { kind: "started" };
    self.postMessage(started);
  });
