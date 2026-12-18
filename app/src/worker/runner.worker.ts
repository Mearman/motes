import type { WorkerResponse } from "@mearman/motes/web";
import { contain } from "../runtime/contain.ts";

/** The requests that arrived while the engine was loading, in order. */
const pending: unknown[] = [];
const queue = (event: MessageEvent<unknown>): void => {
  pending.push(event.data);
};

// The engine instantiates its WebAssembly as it loads, so the runner is imported only once a listener is in place: a module worker dispatches its messages as soon as its own evaluation starts, and a request sent while a static import of the engine was still loading would find no listener and be lost.
self.addEventListener("message", queue);
const { serveRunner } = await import("./serve-runner.ts");
// The runner runs programs it did not write (a link's code), so once the engine has loaded, nothing reaching past the worker stays in reach of them.
contain(globalThis);
const receive = serveRunner((response: WorkerResponse, transfer: readonly Transferable[]) => {
  self.postMessage(response, { transfer: [...transfer] });
});
// Swapping the listeners and answering the queued requests happen in this one task, so no request is reordered or missed.
self.removeEventListener("message", queue);
self.addEventListener("message", (event: MessageEvent<unknown>) => {
  receive(event.data);
});
for (const data of pending.splice(0)) {
  receive(data);
}
