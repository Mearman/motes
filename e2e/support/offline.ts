import { expect } from "@playwright/test";
import type { BrowserContext, Page } from "@playwright/test";

/** One visit's download of the whole app, the Python runtime included, about thirty megabytes, on a shared machine or across the internet; this only guards against a hang. */
export const READY_MS = 300_000;

/** The failure texts each engine gives a request that a navigation cancelled, which is the page moving on and not the network failing: Chromium's, Firefox's and WebKit's two, the second its text for the loads of a document it is leaving, such as the editor's TypeScript libraries a model page is still importing when it is left. */
const CANCELLED = ["net::ERR_ABORTED", "NS_BINDING_ABORTED", "cancelled", "Load request cancelled"];

/** What went wrong while the app ran: requests that failed, requests to another origin, console errors and uncaught exceptions. */
export interface Faults {
  readonly failed: string[];
  readonly foreign: string[];
  readonly errors: string[];
}

/** The faults, and a way to leave a document without counting what its teardown reports. */
export interface FaultWatch {
  readonly faults: Faults;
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
 * @returns The faults, filled in as they happen, and the way to leave a document.
 */
export function watchFaults(context: BrowserContext, page: Page, origin: string): FaultWatch {
  const faults: Faults = { errors: [], failed: [], foreign: [] };
  let leaving = false;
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
      faults.errors.push(`${page.url()}: ${message.text()}`);
    }
  });
  page.on("pageerror", (error) => {
    if (!leaving) {
      faults.errors.push(`${page.url()}: ${error.message}`);
    }
  });

  return {
    faults,
    leave: async () => {
      leaving = true;
      await page.goto("about:blank");
      leaving = false;
    },
  };
}

/**
 * Waits for the app to say it works offline: the service worker has cached the shell and the page has cached the Python runtime.
 * @param page - The app's page.
 */
export async function offlineReady(page: Page): Promise<void> {
  const status = page.getByTestId("offline-status");
  await expect(status).toHaveAttribute("data-offline", "ready", { timeout: READY_MS });
  await expect(status).toContainText("Ready to work offline.");
}

/**
 * Cuts the network the way each engine allows. Every engine is set offline. Chromium also aborts every request that reaches the network, which never touches one its service worker answers from the caches. Firefox and WebKit are set offline only: with a route in place, Firefox's navigations failed offline though the service worker controlled the page, and WebKit applies routes before its service worker, so a route refuses even the requests the service worker would answer ("Blocked by Web Inspector").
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
