/**
 * Reads the number of a message from the page (`SentRequest`), apart from the request itself so that a message whose request is refused, or that came to a runner that did not start, can still be answered. It is a module of its own, importing nothing, because the Python runner's worker needs it before the engine has loaded: a static import of the library there waits on the engine's WebAssembly, and a request sent meanwhile finds no listener and is lost.
 * @param data - The `data` of a message event.
 * @returns The request's number.
 * @throws TypeError when the data has none.
 */
export function requestIdOf(data: unknown): number {
  if (typeof data === "object" && data !== null && "id" in data && typeof data.id === "number") {
    return data.id;
  }
  throw new TypeError("the message to the worker has no request number");
}
