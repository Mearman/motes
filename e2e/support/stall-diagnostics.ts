import { test as base } from "@playwright/test";
import type { Page, Request, TestInfo, Worker } from "@playwright/test";
import { abortWebProcesses } from "./hung-renderer.ts";

/** The name of the attachment a failed test carries. */
export const DIAGNOSTICS_ATTACHMENT = "stall-diagnostics";
/** How often the page's own timer ticks, in milliseconds: WebKit has no Long Tasks API, so a late tick is how a blocked main thread shows there. */
const TICK_MS = 50;
/** How late a tick must be, in milliseconds, to count as a stall: the Long Tasks API's own threshold. */
const STALL_MS = 50;
/** The most stalls kept per kind, so a page that stalls constantly cannot grow the record without bound. */
const KEPT = 200;
/** The most console messages, page errors and failed requests kept, for the same reason. */
const KEPT_MESSAGES = 50;
/** The most of a console message kept, in characters. */
const MESSAGE_CHARS = 300;
/** How long reading the page may take, in milliseconds. A page whose main thread is stuck answers nothing, and that silence is itself the finding, so this only guards against waiting on it. */
const READ_HANG_GUARD_MS = 5000;

/**
 * Run in every document before the app does: records the main thread's stalls twice over, as `longtask` entries where the engine has the Long Tasks API and as late ticks of a timer where it has not (WebKit), and the messages that pass between the page and each worker it starts. It is page script, so it is written as text, outside this file's types.
 *
 * The workers are read from the page's side and never by evaluating in them: Playwright's Firefox crashes the page when a script is evaluated in a worker busy in a task, which is the very worker a failure needs described. The messages are passed on untouched, and a received one is counted without reading its data, so the page and the worker see what they would without the record.
 */
const RECORDER = `
(() => {
  if (globalThis.__motesStalls !== undefined) return;
  const record = { longTaskApi: false, longTasks: [], lateTicks: [] };
  Object.defineProperty(globalThis, "__motesStalls", { value: record });
  const keep = (list, entry) => { if (list.length < ${String(KEPT)}) list.push(entry); };
  // An engine without the entry type accepts the call and records nothing, so support is read from the list, not from the call failing.
  if (PerformanceObserver.supportedEntryTypes.includes("longtask")) {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) keep(record.longTasks, { startMs: Math.round(entry.startTime), durationMs: Math.round(entry.duration) });
    }).observe({ type: "longtask", buffered: true });
    record.longTaskApi = true;
  }
  let last = performance.now();
  setInterval(() => {
    const now = performance.now();
    const late = now - last - ${String(TICK_MS)};
    if (late > ${String(STALL_MS)}) keep(record.lateTicks, { startMs: Math.round(last), durationMs: Math.round(late) });
    last = now;
  }, ${String(TICK_MS)});
  const workers = new Set();
  Object.defineProperty(globalThis, "__motesWorkers", { value: workers });
  globalThis.Worker = class extends globalThis.Worker {
    #messages;
    constructor(url, options) {
      super(url, options);
      this.#messages = { url: new URL(url, document.baseURI).href, startedMs: Math.round(performance.now()), received: 0, lastReceivedMs: null, posted: 0, lastPostedMs: null, postedSinceReceived: 0 };
      workers.add(this.#messages);
      this.addEventListener("message", () => {
        this.#messages.received += 1;
        this.#messages.lastReceivedMs = Math.round(performance.now());
        this.#messages.postedSinceReceived = 0;
      });
    }
    postMessage(...message) {
      super.postMessage(...message);
      this.#messages.posted += 1;
      this.#messages.lastPostedMs = Math.round(performance.now());
      this.#messages.postedSinceReceived += 1;
    }
    terminate() {
      super.terminate();
      workers.delete(this.#messages);
    }
  };
})();
`;

/** Run in the page at a failure: its stall record, the messages of its workers, its service worker registrations and their states. */
const READ_PAGE = `
(async () => {
  const worker = (instance) => (instance === null ? null : instance.state);
  const serviceWorker = "serviceWorker" in navigator
    ? {
        supported: true,
        controller: worker(navigator.serviceWorker.controller),
        registrations: (await navigator.serviceWorker.getRegistrations()).map((registration) => ({
          scope: registration.scope,
          installing: worker(registration.installing),
          waiting: worker(registration.waiting),
          active: worker(registration.active),
        })),
      }
    : { supported: false };
  return { url: location.href, readMs: Math.round(performance.now()), readyState: document.readyState, stalls: globalThis.__motesStalls ?? null, workers: [...(globalThis.__motesWorkers ?? [])], serviceWorker };
})()
`;

/** A request the page made that had neither finished nor failed. */
export interface PendingRequest {
  readonly method: string;
  readonly resourceType: string;
  readonly url: string;
  readonly pendingMs: number;
}

/** A request the page made that failed, such as a script whose import was refused, which the page's own error names without the reason. */
export interface FailedRequest {
  readonly method: string;
  readonly resourceType: string;
  readonly url: string;
  /** The browser's reason, in its own words, such as Chromium's `net::ERR_ABORTED`. */
  readonly reason: string | null;
  /** When it was made, in milliseconds after the page was first observed, or null for one made before that. */
  readonly startedAfterMs: number | null;
  /** When it failed, on the same clock. */
  readonly endedAfterMs: number;
}

/** A change in a service worker of the page: whether its thread runs, and where the worker is in its life. */
export interface ServiceWorkerRun {
  /** When it changed, in milliseconds after the page was first observed. */
  readonly afterMs: number;
  /** The browser's id of the worker's version, which tells an update's worker from the one it replaces. */
  readonly version: string;
  /** Chromium's word for the thread: `stopped`, `starting`, `running` or `stopping`. */
  readonly running: string;
  /** Chromium's word for the worker: `installing`, `activated` and the like. */
  readonly status: string;
}

/** One stall of the main thread. */
export interface Stall {
  readonly startMs: number;
  readonly durationMs: number;
}

/** The messages between the page and a worker it started and has not terminated, counted on the page's side. Every time is in milliseconds on the page's own clock. */
export interface WorkerMessages {
  /** The worker's script. */
  readonly url: string;
  readonly startedMs: number;
  /** How many messages the page has received from it. */
  readonly received: number;
  readonly lastReceivedMs: number | null;
  /** How many messages the page has posted to it. */
  readonly posted: number;
  readonly lastPostedMs: number | null;
  /** How many of those the page posted after the last message it received: above zero for a worker that owes an answer, which one held in a task never gives. A worker that is itself waiting, as for a file, owes its answer in the same way, so the count says that the worker is silent and not why. */
  readonly postedSinceReceived: number;
}

/** What the page reports of itself. */
export interface PageReport {
  readonly url: string;
  /** When the page gave this account, on its own clock: less a worker's {@link WorkerMessages.lastReceivedMs}, it is how long that worker has been silent, which is what shows a worker stuck while it sends messages unasked, as the runner sends the frames of a playing run. */
  readonly readMs: number;
  readonly readyState: string;
  /** Null when the recorder had not run, which is a finding in itself. */
  readonly stalls: {
    readonly longTaskApi: boolean;
    readonly longTasks: readonly Stall[];
    readonly lateTicks: readonly Stall[];
  } | null;
  /** The workers it started and has not terminated, in the order they started. One that ended itself stays listed, and is missing from {@link Diagnostics.workers}. */
  readonly workers: readonly WorkerMessages[];
  readonly serviceWorker:
    | { readonly supported: false }
    | {
        readonly supported: true;
        readonly controller: string | null;
        readonly registrations: readonly {
          readonly scope: string;
          readonly installing: string | null;
          readonly waiting: string | null;
          readonly active: string | null;
        }[];
      };
}

/** A message the page wrote to its console. */
export interface ConsoleEntry {
  readonly type: string;
  readonly text: string;
}

/** What a failed test carries about the page it drove. */
export interface Diagnostics {
  /** The scripts of the page's workers that have not ended, read from the test's side so they are known even when the page answers nothing: the runner's and the Python engine's are among them. Which of them is silent is in the page's own account, {@link PageReport.workers}. */
  readonly workers: readonly string[];
  /** The last messages of the page's console, oldest first. */
  readonly console: readonly ConsoleEntry[];
  /** The uncaught errors of the page. */
  readonly pageErrors: readonly string[];
  /** The requests still in flight, read from the test's side so they are known even when the page answers nothing. */
  readonly pendingRequests: readonly PendingRequest[];
  /** The last requests that failed, oldest first, which are no longer in flight. */
  readonly failedRequests: readonly FailedRequest[];
  /** The last changes in the page's service workers, oldest first, which place a request one of them was answering against its stopping; null in an engine that does not report them. */
  readonly serviceWorkerRuns: readonly ServiceWorkerRun[] | null;
  /** The page's own account of itself, or why it gave none: a page that did not answer within the guard has a main thread that was stuck. */
  readonly page: PageReport | { readonly unreadable: string };
  /** How long after the page was first observed its renderer crashed, in milliseconds, or null when it did not: a crashed page answers nothing, and when it crashed places the crash against the test's own steps. */
  readonly crashedAfterMs: number | null;
  /** The processes ended so the system kept their stacks, for a WebKit page that neither answered nor crashed on a machine that keeps cores: each has a report in the job's crash reports, named by its number. Empty for any other page. */
  readonly abortedForStacks: readonly number[];
}

/** What a failed test's diagnostics need of the test's information: whether it failed, and a way to attach a file. */
export type Attaching = Pick<TestInfo, "attach" | "expectedStatus" | "status">;

/** Reads a page and its requests at a moment. */
export interface Collector {
  readonly collect: () => Promise<Diagnostics>;
}

/**
 * Waits for a read, or says it was not answered in time.
 * @param read - Starts the read.
 * @param answerMs - How long to wait for it.
 * @returns What it returned, or why it gave nothing and whether that was its silence.
 */
async function answeredWithin<T>(
  read: () => Promise<T>,
  answerMs: number,
): Promise<{ readonly answer: T } | { readonly silent: boolean; readonly unanswered: string }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const silence = new Promise<{ readonly silent: true; readonly unanswered: string }>((resolve) => {
    timer = setTimeout(() => {
      resolve({ silent: true, unanswered: `did not answer within ${String(answerMs)} ms` });
    }, answerMs);
  });
  const answered = read().then(
    (answer) => ({ answer }),
    (error: unknown) => ({
      silent: false,
      unanswered: error instanceof Error ? error.message : String(error),
    }),
  );
  try {
    return await Promise.race([answered, silence]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Notes every change in the service workers of a page, which only Chromium's own protocol reports: a page learns of a worker's state but not of its thread stopping.
 * @param page - The page.
 * @param note - Called with each change.
 * @returns Whether the engine reports them.
 */
async function watchServiceWorkers(
  page: Page,
  note: (change: Readonly<Omit<ServiceWorkerRun, "afterMs">>) => void,
): Promise<boolean> {
  const context = page.context();
  if (context.browser()?.browserType().name() !== "chromium") {
    return false;
  }
  const session = await context.newCDPSession(page);
  session.on("ServiceWorker.workerVersionUpdated", ({ versions }) => {
    for (const { runningStatus, status, versionId } of versions) {
      note({ running: runningStatus, status, version: versionId });
    }
  });
  await session.send("ServiceWorker.enable");

  return true;
}

/**
 * Tracks what a page does from the test's side, where a stuck page cannot hide it: the requests it makes until each finishes, those that failed, its service workers' runs, the workers it starts until each ends, its console, its uncaught errors and when its renderer crashed. Also gives the page the recorder of main-thread stalls and of its workers' messages, which must run before the page's own script, so call this before the first navigation.
 * @param page - The page.
 * @returns A collector of the page's diagnostics, which keeps counting from now.
 */
export async function observe(page: Page): Promise<Collector> {
  await page.addInitScript(RECORDER);
  const started = new Map<Request, number>();
  const workers = new Set<Worker>();
  let messages: readonly ConsoleEntry[] = [];
  let errors: readonly string[] = [];
  const observedAt = Date.now();
  let crashedAfterMs: number | null = null;
  page.on("crash", () => {
    crashedAfterMs = Date.now() - observedAt;
  });
  page.on("request", (request) => {
    started.set(request, Date.now());
  });
  page.on("requestfinished", (request) => {
    started.delete(request);
  });
  let failed: readonly FailedRequest[] = [];
  page.on("requestfailed", (request) => {
    const startedAt = started.get(request);
    started.delete(request);
    failed = [
      ...failed,
      {
        endedAfterMs: Date.now() - observedAt,
        method: request.method(),
        reason: request.failure()?.errorText ?? null,
        resourceType: request.resourceType(),
        startedAfterMs: startedAt === undefined ? null : startedAt - observedAt,
        url: request.url(),
      },
    ].slice(-KEPT_MESSAGES);
  });
  let runs: readonly ServiceWorkerRun[] = [];
  const reportsRuns = await watchServiceWorkers(page, (change) => {
    runs = [...runs, { afterMs: Date.now() - observedAt, ...change }].slice(-KEPT);
  });
  page.on("worker", (worker) => {
    workers.add(worker);
    worker.on("close", () => {
      workers.delete(worker);
    });
  });
  page.on("console", (message) => {
    messages = [
      ...messages,
      { text: message.text().slice(0, MESSAGE_CHARS), type: message.type() },
    ].slice(-KEPT_MESSAGES);
  });
  page.on("pageerror", (error) => {
    errors = [...errors, error.message.slice(0, MESSAGE_CHARS)].slice(-KEPT_MESSAGES);
  });

  return {
    collect: async () => {
      const now = Date.now();
      const pendingRequests = [...started].map(([request, at]) => ({
        method: request.method(),
        pendingMs: now - at,
        resourceType: request.resourceType(),
        url: request.url(),
      }));
      const read = await answeredWithin(
        async () => page.evaluate<PageReport>(READ_PAGE),
        READ_HANG_GUARD_MS,
      );
      // Read before the abort, which is itself reported as a crash.
      const crashed = crashedAfterMs;
      const isHung =
        "silent" in read &&
        read.silent &&
        crashed === null &&
        page.context().browser()?.browserType().name() === "webkit";

      return {
        abortedForStacks: isHung ? await abortWebProcesses() : [],
        console: messages,
        crashedAfterMs: crashed,
        failedRequests: failed,
        page: "answer" in read ? read.answer : { unreadable: read.unanswered },
        pageErrors: errors,
        pendingRequests,
        serviceWorkerRuns: reportsRuns ? runs : null,
        workers: [...workers].map((worker) => worker.url()),
      };
    },
  };
}

/**
 * Attaches the diagnostics to a test that did not end as expected.
 * @param info - The test's information.
 * @param collector - What reads the page.
 * @param name - The attachment's name, which tells the pages of one test apart.
 * @returns Whether anything was attached.
 */
export async function attachIfFailed(
  info: Readonly<Attaching>,
  collector: Readonly<Collector>,
  name: string = DIAGNOSTICS_ATTACHMENT,
): Promise<boolean> {
  if (info.status === info.expectedStatus) {
    return false;
  }
  await info.attach(name, {
    body: JSON.stringify(await collector.collect(), undefined, 2),
    contentType: "application/json",
  });

  return true;
}

/** The collector of each page a fixture made, so the test that holds the page can reach it. */
const collectors = new WeakMap<Page, Collector>();

/**
 * Runs the work a check does in a page it made for itself, and attaches the page's diagnostics if the work throws: the page is closed once the check ends, so a fixture cannot read it then.
 * @param collector - The page's collector, from {@link observe}.
 * @param work - What the check does in the page.
 * @returns What the work returns.
 * @throws What the work throws, after the diagnostics are attached.
 */
export async function diagnosedIn<T>(
  collector: Readonly<Collector>,
  work: () => Promise<T>,
): Promise<T> {
  try {
    return await work();
  } catch (error) {
    // The test has not ended, so its status says nothing yet: a throw is the failure.
    await base.info().attach(DIAGNOSTICS_ATTACHMENT, {
      body: JSON.stringify(await collector.collect(), undefined, 2),
      contentType: "application/json",
    });
    throw error;
  }
}

/**
 * Playwright's `test`, with every page of a test recording its main-thread stalls, its service worker, its workers, its console and its requests in flight and failed, and a failed test carrying them as the {@link DIAGNOSTICS_ATTACHMENT} attachment: the next stall that no trace can place then names what was stuck. A page a check makes for itself (its own browser or context) is given the same by {@link observe}.
 */
export const test = base.extend<{ diagnostics: Collector }>({
  diagnostics: async ({ page }, use) => {
    const collector = collectors.get(page);
    if (collector === undefined) {
      throw new Error("the page was not observed");
    }
    await use(collector);
  },
  // Instruments the `page` every test is given. It is torn down before the page it wraps, which is still open to be read.
  page: async ({ page }, use, testInfo) => {
    const collector = await observe(page);
    collectors.set(page, collector);
    await use(page);
    await attachIfFailed(testInfo, collector);
  },
});
