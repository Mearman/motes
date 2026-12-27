import { runInNewContext } from "node:vm";

/** What the service worker's `fetch` listener reads of the event it answers. */
interface FetchEventLike {
  readonly type: "fetch";
  readonly request: Request;
  readonly respondWith: (response: Response | Promise<Response>) => void;
  readonly waitUntil: (work: Readonly<Promise<unknown>>) => void;
}

/** Asks a service worker for an address and gives the key of the cache entry it answered from. */
export type AskServiceWorker = (address: string) => Promise<string>;

/**
 * Runs a built service worker against a cache that holds every entry it looks up, so a check reads which key the worker's own code asks the cache for. The worker has no network: an address it does not answer from a cache fails.
 * @param source - The service worker's source.
 * @param scope - The address the service worker controls.
 * @returns A function that sends the worker one request.
 */
export function serviceWorkerHost(source: string, scope: string): AskServiceWorker {
  const answers: ((event: FetchEventLike) => void)[] = [];
  const context: Record<string, unknown> = {
    Request,
    Response,
    URL,
    // The runtime tells its own events from the browser's by this class; the ones sent here carry the parts it reads.
    FetchEvent: Event,
    addEventListener: (type: string, listener: (event: FetchEventLike) => void) => {
      if (type === "fetch") {
        answers.push(listener);
      }
    },
    // The body names the key, so the answer to a request says which entry it came from.
    caches: { match: async (key: Request) => Promise.resolve(new Response(key.url)) },
    location: new URL("sw.js", scope),
    registration: { scope },
  };
  context.self = context;
  runInNewContext(source, context);

  return async (address) => {
    const sent: (Response | Promise<Response>)[] = [];
    const work: Readonly<Promise<unknown>>[] = [];
    for (const answer of answers) {
      answer({
        request: new Request(address),
        respondWith: (response) => {
          sent.push(response);
        },
        type: "fetch",
        waitUntil: (pending) => {
          work.push(pending);
        },
      });
    }
    const [response] = sent;
    if (response === undefined) {
      throw new Error(`the service worker leaves ${address} to the network`);
    }
    const key = await (await response).text();
    await Promise.all(work);

    return key;
  };
}
