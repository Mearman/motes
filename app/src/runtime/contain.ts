/** What a worker's realm offers that reaches past the worker: the site's storage (the service worker's caches, which serve the app, and IndexedDB), the network, and other workers and channels that could. */
export const OUTWARD_CAPABILITIES = [
  "BroadcastChannel",
  "EventSource",
  "SharedWorker",
  "WebSocket",
  "WebTransport",
  "Worker",
  "XMLHttpRequest",
  "caches",
  "fetch",
  "importScripts",
  "indexedDB",
] as const;
/** What a worker's navigator offers that reaches the site's storage (the origin's file system and its quota) or its service worker. */
export const OUTWARD_NAVIGATOR = ["serviceWorker", "storage"] as const;

/** The global object of a worker, as far as containing it needs: its own properties and its navigator's. */
interface WorkerScope {
  readonly navigator: object;
}

/**
 * Takes a name out of an object and every prototype it inherits from, so neither the object nor anything reached through its prototypes still offers it.
 * @param target - The object.
 * @param name - The name.
 * @throws Error when a property of that name cannot be deleted.
 */
function takeOut(target: object, name: string): void {
  for (
    let holder: object | null = target;
    holder !== null;
    holder = Reflect.getPrototypeOf(holder)
  ) {
    if (Object.hasOwn(holder, name) && !Reflect.deleteProperty(holder, name)) {
      throw new Error(`the worker cannot take ${name} away from the code it runs`);
    }
  }
}

/**
 * Takes away from a worker's realm what reaches past the worker (`OUTWARD_CAPABILITIES`, `OUTWARD_NAVIGATOR`), before it runs code it did not write, as code a link carries: the code then has the engine and the worker's own messages to the page, and none of the site's storage. A module import by the code is not a global and still reaches the network, though only to load code into this same realm. Called once the worker has loaded all it needs, since it cannot fetch more after.
 * @param scope - The worker's global object.
 * @throws Error when a capability cannot be taken away, so the code is never run with it in reach.
 */
export function contain(scope: WorkerScope): void {
  for (const name of OUTWARD_CAPABILITIES) {
    takeOut(scope, name);
  }
  for (const name of OUTWARD_NAVIGATOR) {
    takeOut(scope.navigator, name);
  }
}
