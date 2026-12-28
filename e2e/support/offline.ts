import { expect } from "@playwright/test";
import { test } from "./stall-diagnostics.ts";
import type { BrowserContext, Page } from "@playwright/test";
import { precacheEntries } from "../../app/src/offline/precache-manifest.ts";
import { describeRefusal, withEvidence } from "./failure-report.ts";

/** One visit's download of the whole app, the Python runtime included, about thirty megabytes, on a shared machine or across the internet; this only guards against a hang. */
export const READY_MS = 300_000;

/** The failure texts each engine gives a request that a navigation cancelled, which is the page moving on and not the network failing: Chromium's, Firefox's and WebKit's two, the second its text for the loads of a document it is leaving, such as the editor's TypeScript libraries a model page is still importing when it is left. */
const CANCELLED = ["net::ERR_ABORTED", "NS_BINDING_ABORTED", "cancelled", "Load request cancelled"];

/** The status of a response the cache validated, which is not a failure. */
const NOT_MODIFIED = 304;

/** What went wrong while the app ran: requests that failed, requests to another origin, console errors and uncaught exceptions. */
export interface Faults {
  readonly failed: string[];
  readonly foreign: string[];
  readonly errors: string[];
}

/**
 * Records the service worker's lifecycle in each document, from the page's own side: every `register` call and its outcome, every state the installing worker passes through and every change of controller. A script, since it runs in the page before the app does and so closes over nothing.
 */
const RECORD_SERVICE_WORKER = `(() => {
  const entries = [];
  Object.defineProperty(globalThis, "motesServiceWorkerLog", { value: entries });
  if (!("serviceWorker" in navigator)) {
    return;
  }
  const note = (text) => {
    entries.push(Math.round(performance.now()) + " ms: " + text);
  };
  const watch = (worker) => {
    note("worker " + worker.state);
    worker.addEventListener("statechange", () => {
      note("worker " + worker.state);
    });
  };
  const register = ServiceWorkerContainer.prototype.register;
  ServiceWorkerContainer.prototype.register = function (...args) {
    note("register " + String(args[0]));
    return register.apply(this, args).then(
      (registration) => {
        note("register resolved");
        if (registration.installing !== null) {
          watch(registration.installing);
        }
        registration.addEventListener("updatefound", () => {
          note("update found");
          if (registration.installing !== null) {
            watch(registration.installing);
          }
        });

        return registration;
      },
      (error) => {
        note("register rejected: " + String(error));
        throw error;
      },
    );
  };
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    note("controller changed");
  });
})();`;

/** What the page itself reports of its service worker, caches and offline status, read in the page. */
const READ_OFFLINE_STATE = `(async () => {
  const registrations = await navigator.serviceWorker.getRegistrations();
  const names = await caches.keys();
  const stores = [];
  for (const name of names) {
    stores.push(name + ": " + (await (await caches.open(name)).keys()).length + " entries");
  }
  const worker = (registration) =>
    ["installing", "waiting", "active"]
      .map((slot) => slot + "=" + (registration[slot]?.state ?? "none"))
      .join(" ");

  return {
    caches: stores,
    controlled: navigator.serviceWorker.controller !== null,
    log: [...(globalThis.motesServiceWorkerLog ?? [])],
    registrations: registrations.map((registration) => registration.scope + " " + worker(registration)),
    status: document.querySelector('[data-testid="offline-status"]')?.outerHTML ?? "no status element",
    statusText: document.querySelector('[data-testid="offline-status"]')?.textContent ?? "no status element",
  };
})()`;

/** The faults, and a way to leave a document without counting what its teardown reports. */
export interface FaultWatch {
  readonly faults: Faults;
  /**
   * Every answer so far that was not a success, with what the host's edge said of it.
   * @returns One description per answer, in order.
   */
  readonly refused: () => readonly string[];
  /**
   * Describes how far the service worker got, for a first visit that never became ready: its registration and install states, the caches' entry counts, the status element, every response that was not a success and every request that failed (cancelled ones too), and the console's errors and warnings from the page and its workers.
   * @returns The description, one fact per line.
   */
  readonly describeInstall: () => Promise<string>;
  /**
   * Leaves the open document for a blank page. A module the old document was still importing fails as the document goes, which Firefox reports as an uncaught error of that document; what is reported while it goes is its teardown, not a fault of the app.
   * @returns Settles once the blank page has loaded.
   */
  readonly leave: () => Promise<void>;
}

/**
 * Records every request that fails or leaves the app's origin, every console error and every uncaught exception, across the page and its workers. A request a navigation cancelled is not a failure.
 * @param context - The browser context the app runs in.
 * @param page - The app's page.
 * @param origin - The app's origin; every request must stay on it.
 * @returns The faults, filled in as they happen, and the way to leave a document, once the recording of the service worker is in place for every document the context opens.
 */
export async function watchFaults(
  context: BrowserContext,
  page: Page,
  origin: string,
): Promise<FaultWatch> {
  const faults: Faults = { errors: [], failed: [], foreign: [] };
  const refused: string[] = [];
  const dropped: string[] = [];
  const messages: string[] = [];
  const workers: string[] = [];
  let leaving = false;
  await context.addInitScript(RECORD_SERVICE_WORKER);
  context.on("serviceworker", (worker) => {
    workers.push(`service worker script ${worker.url()}`);
  });
  context.on("response", (response) => {
    if (!response.ok() && response.status() !== NOT_MODIFIED) {
      refused.push(
        describeRefusal({
          headers: response.headers(),
          status: response.status(),
          url: response.url(),
        }),
      );
    }
  });
  context.on("requestfailed", (request) => {
    dropped.push(`${request.url()}: ${request.failure()?.errorText ?? ""}`);
  });
  context.on("console", (message) => {
    if (message.type() === "error" || message.type() === "warning") {
      messages.push(`${message.type()}: ${message.text()}`);
    }
  });
  context.on("request", (request) => {
    const url = new URL(request.url());
    if ((url.protocol === "http:" || url.protocol === "https:") && url.origin !== origin) {
      faults.foreign.push(request.url());
    }
  });
  context.on("requestfailed", (request) => {
    const reason = request.failure()?.errorText ?? "";
    if (!CANCELLED.includes(reason)) {
      faults.failed.push(`${request.url()}: ${reason}`);
    }
  });
  page.on("console", (message) => {
    if (message.type() === "error" && !leaving) {
      // The message of a file the host refused does not name the file; where it was logged from does.
      faults.errors.push(`${page.url()}: ${message.text()} (${message.location().url})`);
    }
  });
  page.on("pageerror", (error) => {
    if (!leaving) {
      faults.errors.push(`${page.url()}: ${error.message}`);
    }
  });

  return {
    describeInstall: async () => {
      const read: unknown = await page.evaluate(READ_OFFLINE_STATE).catch((error: unknown) => ({
        unreadable: String(error),
      }));

      return [
        `page state: ${JSON.stringify(read, undefined, 2)}`,
        `workers: ${JSON.stringify(workers)}`,
        `responses that were not a success: ${JSON.stringify(refused)}`,
        `requests that failed: ${JSON.stringify(dropped)}`,
        `console errors and warnings: ${JSON.stringify(messages)}`,
      ].join("\n");
    },
    faults,
    refused: () => [...refused],
    leave: async () => {
      leaving = true;
      await page.goto("about:blank");
      leaving = false;
    },
  };
}

/**
 * Waits for the app to say it works offline: the service worker has cached the shell and the page has cached the Python runtime. When it never does, the test keeps a description of the service worker's install, including the status's own reason, as an attachment and in the failure's message, so a first visit that stalls leaves its evidence in the report and in the log.
 * @param page - The app's page.
 * @param watch - The fault watch of the page's context.
 */
export async function offlineReady(page: Page, watch: FaultWatch): Promise<void> {
  const status = page.getByTestId("offline-status");
  try {
    await expect(status).toHaveAttribute("data-offline", "ready", { timeout: READY_MS });
  } catch (error) {
    const description = await watch.describeInstall();
    await test.info().attach("service-worker-install.txt", {
      body: description,
      contentType: "text/plain",
    });
    throw withEvidence(error, "service worker install", description);
  }
  await expect(status).toContainText("Ready to work offline.");
}

/**
 * Waits for the page to show a build after the user took an update: the waiting service worker must activate, take the page over and reload it. When the page still shows the old build, the test keeps a description of the service worker's registration (which of its installing, waiting and active workers exist and in which state), whether the page's controller changed and the caches, as an attachment and in the failure's message, so a stalled activation, a lost message to the waiting worker and a reload that never followed the takeover can be told apart from the report or the log.
 * @param page - The app's page.
 * @param watch - The fault watch of the page's context.
 * @param build - The build the page must show.
 * @param timeout - How long the page may take to show it, in milliseconds.
 */
export async function updateTaken(
  page: Page,
  watch: FaultWatch,
  build: string,
  timeout: number,
): Promise<void> {
  try {
    await expect(page.getByTestId("offline-status")).toHaveAttribute("data-build", build, {
      timeout,
    });
  } catch (error) {
    const description = await watch.describeInstall();
    await test.info().attach("service-worker-update.txt", {
      body: description,
      contentType: "text/plain",
    });
    throw withEvidence(error, "service worker update", description);
  }
}

/**
 * Cuts the network the way each engine allows. Every engine is set offline. Chromium also aborts every request that reaches the network, which never touches one its service worker answers from the caches. Firefox and WebKit are set offline only: with a route in place, Firefox's navigations failed offline though the service worker controlled the page, and WebKit applies routes before its service worker, so a route refuses even the requests the service worker would answer ("Blocked by Web Inspector"). Being offline does not stop Firefox from fetching and installing a new service worker, so a later build deployed after the cut takes over a page opened later there.
 * @param context - The browser context.
 * @param browserName - The engine.
 */
export async function cutNetwork(context: BrowserContext, browserName: string): Promise<void> {
  await context.setOffline(true);
  if (browserName === "chromium") {
    await context.route("**/*", async (route) => route.abort("internetdisconnected"));
  }
}

/**
 * Whether a service worker controls the page, so its requests are answered from the caches.
 * @param page - The page.
 * @returns True when one does.
 */
export async function controlled(page: Page): Promise<boolean> {
  return page.evaluate<boolean>("navigator.serviceWorker.controller !== null");
}

/** An origin to resolve the manifest's paths against, so they come back as they are written. */
const MANIFEST_ORIGIN = "https://motes.invalid/";

/**
 * The files a generated service worker precaches, read from its precache manifest.
 * @param source - The service worker's source.
 * @returns The paths below the app's base, as the manifest lists them.
 */
export function precacheManifest(source: string): string[] {
  return precacheEntries(source, `${MANIFEST_ORIGIN}sw.js`).map((entry) =>
    entry.url.slice(MANIFEST_ORIGIN.length),
  );
}

/** Where a cached request came from: the cache that holds it and its address. */
export interface CachedRequest {
  readonly cache: string;
  readonly url: string;
}

/**
 * Every request the page's caches hold, which is what the service worker answers from with the network cut. A precache entry is stored under its address and a revision in the query, which is dropped here, so an entry is named by the address the app asks for.
 * @param page - The app's page.
 * @returns The requests, each with the cache that holds it.
 */
export async function cachedRequests(page: Page): Promise<CachedRequest[]> {
  return page.evaluate<CachedRequest[]>(`(async () => {
    const found = [];
    for (const cache of await caches.keys()) {
      for (const request of await (await caches.open(cache)).keys()) {
        const url = new URL(request.url);
        url.search = "";
        found.push({ cache, url: url.href });
      }
    }

    return found;
  })()`);
}

/**
 * The addresses among these that the page cannot load, each fetched through the service worker, so a file stored but not served is found.
 * @param page - The app's page.
 * @param urls - The addresses.
 * @returns Each address that did not answer with a success, with what it answered.
 */
export async function unloadable(page: Page, urls: readonly string[]): Promise<string[]> {
  return page.evaluate<string[], readonly string[]>(
    async (addresses) =>
      (
        await Promise.all(
          addresses.map(async (address) => {
            try {
              const response = await fetch(address);

              return response.ok ? undefined : `${String(response.status)} ${address}`;
            } catch (error) {
              return `${String(error)} ${address}`;
            }
          }),
        )
      ).filter((failure) => failure !== undefined),
    urls,
  );
}
