import { test as base } from "@playwright/test";
import type { Page, Request, TestInfo } from "@playwright/test";

/** The name of the attachment a failed test carries. */
export const DIAGNOSTICS_ATTACHMENT = "stall-diagnostics";
/** How often the page's own timer ticks, in milliseconds: WebKit has no Long Tasks API, so a late tick is how a blocked main thread shows there. */
const TICK_MS = 50;
/** How late a tick must be, in milliseconds, to count as a stall: the Long Tasks API's own threshold. */
const STALL_MS = 50;
/** The most stalls kept per kind, so a page that stalls constantly cannot grow the record without bound. */
const KEPT = 200;
/** How long reading the page may take, in milliseconds. A page whose main thread is stuck answers nothing, and that silence is itself the finding, so this only guards against waiting on it. */
const READ_HANG_GUARD_MS = 5000;

/**
 * Run in every document before the app does: records the main thread's stalls twice over, as `longtask` entries where the engine has the Long Tasks API and as late ticks of a timer where it has not (WebKit). It is page script, so it is written as text, outside this file's types.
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
})();
`;

/** Run in the page at a failure: its stall record, its service worker registrations and their states. */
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
  return { url: location.href, readyState: document.readyState, stalls: globalThis.__motesStalls ?? null, serviceWorker };
})()
`;

/** A request the page made that had neither finished nor failed. */
export interface PendingRequest {
  readonly method: string;
  readonly resourceType: string;
  readonly url: string;
  readonly pendingMs: number;
}

/** One stall of the main thread. */
export interface Stall {
  readonly startMs: number;
  readonly durationMs: number;
}

/** What the page reports of itself. */
export interface PageReport {
  readonly url: string;
  readonly readyState: string;
  /** Null when the recorder had not run, which is a finding in itself. */
  readonly stalls: {
    readonly longTaskApi: boolean;
    readonly longTasks: readonly Stall[];
    readonly lateTicks: readonly Stall[];
  } | null;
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

/** What a failed test carries about the page it drove. */
export interface Diagnostics {
  /** The requests still in flight, read from the test's side so they are known even when the page answers nothing. */
  readonly pendingRequests: readonly PendingRequest[];
  /** The page's own account of itself, or why it gave none: a page that did not answer within the guard has a main thread that was stuck. */
  readonly page: PageReport | { readonly unreadable: string };
}

/** What a failed test's diagnostics need of the test's information: whether it failed, and a way to attach a file. */
export type Attaching = Pick<TestInfo, "attach" | "expectedStatus" | "status">;

/** Reads a page and its requests at a moment. */
export interface Collector {
  readonly collect: () => Promise<Diagnostics>;
}

/**
 * Tracks the requests a page makes until each finishes or fails.
 * @param page - The page.
 * @returns A collector of the page's diagnostics, which keeps counting from now.
 */
export function collectorFor(page: Page): Collector {
  const started = new Map<Request, number>();
  page.on("request", (request) => {
    started.set(request, Date.now());
  });
  page.on("requestfinished", (request) => {
    started.delete(request);
  });
  page.on("requestfailed", (request) => {
    started.delete(request);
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
      const read = page.evaluate<PageReport>(READ_PAGE).catch((error: unknown) => ({
        unreadable: error instanceof Error ? error.message : String(error),
      }));
      const silent = new Promise<{ unreadable: string }>((resolve) => {
        setTimeout(() => {
          resolve({ unreadable: `the page did not answer within ${String(READ_HANG_GUARD_MS)} ms` });
        }, READ_HANG_GUARD_MS);
      });

      return { page: await Promise.race([read, silent]), pendingRequests };
    },
  };
}

/**
 * Attaches the diagnostics to a test that did not end as expected.
 * @param info - The test's information.
 * @param collector - What reads the page.
 * @returns Whether anything was attached.
 */
export async function attachIfFailed(
  info: Readonly<Attaching>,
  collector: Readonly<Collector>,
): Promise<boolean> {
  if (info.status === info.expectedStatus) {
    return false;
  }
  await info.attach(DIAGNOSTICS_ATTACHMENT, {
    body: JSON.stringify(await collector.collect(), undefined, 2),
    contentType: "application/json",
  });

  return true;
}

/**
 * Playwright's `test`, with every page recording its main-thread stalls, its service worker and its requests in flight, and a failed test carrying them as the {@link DIAGNOSTICS_ATTACHMENT} attachment: the next stall that no trace can place then names what was stuck.
 */
export const test = base.extend<{ diagnostics: Collector }>({
  diagnostics: [
    async ({ page }, use, testInfo) => {
      await page.addInitScript(RECORDER);
      const collector = collectorFor(page);
      await use(collector);
      await attachIfFailed(testInfo, collector);
    },
    { auto: true },
  ],
});

export { expect } from "@playwright/test";
