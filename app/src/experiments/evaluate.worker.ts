import { evaluateRun } from "@mearman/motes-wasm";
import type { EvaluatedMessage, EvaluateMessage } from "./protocol.ts";

// Importing the package instantiates the engine once for the life of the worker; every run after that reuses it.
self.addEventListener("message", (event: MessageEvent<EvaluateMessage>) => {
  const { id, options, run } = event.data;
  let answer: EvaluatedMessage;
  try {
    answer = { id, kind: "record", record: evaluateRun(options, run) };
  } catch (error) {
    answer = { id, kind: "error", message: error instanceof Error ? error.message : String(error) };
  }
  self.postMessage(answer);
});
