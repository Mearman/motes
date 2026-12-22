import type { ConsoleMessage, Page, Worker } from "@playwright/test";

/** The binding through which the page reports a failed worker to the test. */
const BINDING = "__motesWorkerFailed";
/** The most console lines a failure quotes, newest last. */
const QUOTED_LINES = 10;
/** The most of one console line quoted, in characters. */
const LINE_CHARS = 300;

/** What a page reports of a worker it started that failed: an `error` event, with the message the engine gave when it gave one, or a `messageerror` event. */
export type WorkerFailure =
  | {
      readonly kind: "error";
      readonly url: string;
      readonly message: string;
      readonly filename: string;
      readonly line: number;
    }
  | { readonly kind: "messageerror"; readonly url: string };

/**
 * Run in every document of a watched page before its own scripts: every `Worker` and `SharedWorker` the page constructs, whether the page's own script or a check starts it, reports its `error` and `messageerror` events to the test through the binding. The listeners do not cancel the event, so the engine still logs it. It is page script, so it is written as text, outside this file's types.
 */
const REPORTER = `
(() => {
  const report = (failure) => { globalThis.${BINDING}(JSON.stringify(failure)); };
  const watched = (Native) => class extends Native {
    constructor(url, options) {
      super(url, options);
      const where = String(url);
      this.addEventListener("error", (event) => {
        // WebKit gives a worker whose module fails to load a plain Event, with no message, file or line.
        report({ kind: "error", url: where, message: event.message ?? "", filename: event.filename ?? "", line: event.lineno ?? 0 });
      });
      (this.port ?? this).addEventListener("messageerror", () => { report({ kind: "messageerror", url: where }); });
    }
  };
  globalThis.Worker = watched(globalThis.Worker);
  if (globalThis.SharedWorker !== undefined) globalThis.SharedWorker = watched(globalThis.SharedWorker);
})();
`;

/**
 * Reads a failure the page reported.
 * @param text - The JSON the page sent.
 * @returns The failure.
 * @throws When the text is not a failure the reporter sends.
 */
export function parseWorkerFailure(text: string): WorkerFailure {
  const value: unknown = JSON.parse(text);
  if (typeof value !== "object" || value === null || !("kind" in value) || !("url" in value)) {
    throw new Error(`the page reported no worker failure: ${text}`);
  }
  const { kind, url } = value;
  if (typeof url !== "string") {
    throw new Error(`the page reported a worker failure with no URL: ${text}`);
  }
  if (kind === "messageerror") {
    return { kind, url };
  }
  if (
    kind === "error" &&
    "message" in value &&
    typeof value.message === "string" &&
    "filename" in value &&
    typeof value.filename === "string" &&
    "line" in value &&
    typeof value.line === "number"
  ) {
    return { filename: value.filename, kind, line: value.line, message: value.message, url };
  }
  throw new Error(`the page reported a worker failure of an unknown form: ${text}`);
}

/**
 * Says what a failed worker reported, in one line.
 * @param failure - The failure.
 * @returns The description.
 */
export function describeWorkerFailure(failure: Readonly<WorkerFailure>): string {
  if (failure.kind === "messageerror") {
    return `the worker ${failure.url} was sent a message it could not deserialise (messageerror)`;
  }
  if (failure.message === "") {
    return `the worker ${failure.url} fired an error event with no message, which is how WebKit reports a worker script or module import that failed to load`;
  }
  const at = failure.filename === "" ? "" : ` at ${failure.filename}:${String(failure.line)}`;

  return `the worker ${failure.url} failed: ${failure.message}${at}`;
}

/** What ends a wait at once: the first failure the page or one of its workers reports. */
export class Tripwire {
  readonly #lines: string[] = [];

  readonly #waiting = new Set<(error: Error) => void>();

  #failure: Error | undefined;

  /**
   * Keeps a console line to quote when the wire trips, so a failure carries what the page and its workers last logged.
   * @param line - The line.
   */
  log(line: string): void {
    this.#lines.push(line.slice(0, LINE_CHARS));
    if (this.#lines.length > QUOTED_LINES) {
      this.#lines.shift();
    }
  }

  /**
   * Trips the wire: every wait in {@link during}, current or later, fails with this reason. Only the first reason counts, since what follows a crash or a failed worker is its consequence.
   * @param reason - What failed.
   */
  trip(reason: string): void {
    if (this.#failure !== undefined) {
      return;
    }
    const quoted =
      this.#lines.length === 0 ? "" : `\nlast console lines:\n${this.#lines.join("\n")}`;
    const failure = new Error(`${reason}${quoted}`);
    this.#failure = failure;
    for (const reject of this.#waiting) {
      reject(failure);
    }
    this.#waiting.clear();
  }

  /**
   * Waits for work, failing at once with the page's or a worker's own failure when one comes first or has already come. The work itself may never settle (a read of a worker in a crashed page is never answered), so it is raced rather than awaited.
   * @param work - The work.
   * @returns What the work returned.
   */
  async during<T>(work: Readonly<Promise<T>>): Promise<T> {
    // Left unset when the wire had already tripped, since the wait then fails at once.
    let pending: ((error: Error) => void) | undefined;
    const tripped = new Promise<never>((_resolve, reject) => {
      if (this.#failure === undefined) {
        pending = reject;
        this.#waiting.add(reject);
      } else {
        reject(this.#failure);
      }
    });
    try {
      return await Promise.race([work, tripped]);
    } finally {
      if (pending !== undefined) {
        this.#waiting.delete(pending);
      }
    }
  }
}

/**
 * Describes a console message with where it came from.
 * @param source - The page or the worker's URL.
 * @param message - The message.
 * @returns The line.
 */
function consoleLine(source: string, message: Readonly<ConsoleMessage>): string {
  return `[${source} ${message.type()}] ${message.text()}`;
}

/**
 * Watches a page for anything that means a worker it starts can never publish: the worker's own `error` or `messageerror` event, an uncaught error in the page, the page's renderer crashing or the page closing, and a worker ending. A wait wrapped in the returned wire's {@link Tripwire.during} fails at once with that failure and the last console lines of the page and its workers, rather than waiting out its limit. Call it before the page's first navigation, so the reporter runs before the page's own script.
 * @param page - The page.
 * @returns The page's wire.
 */
export async function watchWorkers(page: Page): Promise<Tripwire> {
  const wire = new Tripwire();
  await page.exposeBinding(BINDING, (_source, text: string) => {
    wire.trip(describeWorkerFailure(parseWorkerFailure(text)));
  });
  await page.addInitScript(REPORTER);
  page.on("console", (message) => {
    wire.log(consoleLine("page", message));
  });
  page.on("pageerror", (error) => {
    wire.trip(`the page threw: ${error.message}`);
  });
  page.on("crash", () => {
    wire.trip(
      "the page crashed: its renderer process ended, with no error in the page or its workers",
    );
  });
  page.on("close", () => {
    wire.trip("the page closed");
  });
  page.on("worker", (worker: Readonly<Worker>) => {
    worker.on("console", (message) => {
      wire.log(consoleLine(worker.url(), message));
    });
    worker.on("close", () => {
      wire.trip(`the worker ${worker.url()} ended`);
    });
  });

  return wire;
}
