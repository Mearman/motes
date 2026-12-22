import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect } from "@playwright/test";
import { diagnosedIn, observe, test } from "./support/stall-diagnostics.ts";
import { offlineReady, precacheManifest, watchFaults } from "./support/offline.ts";
import { serveBuild } from "./support/static-server.ts";

/** The app's build, which the configuration's web server writes before any spec runs. */
const DIST = join(import.meta.dirname, "..", "app", "dist");
/** A first load of the whole app, the Python runtime included; this only guards against a hang. */
const TEST_MS = 600_000;
/** A file the service worker precaches and a first visit to the gallery never loads: the Python worker's script, which only a run of a model's Python asks for. Its answer is held back, so the first install is under way while the page reloads, as it is on a slow network. */
const HELD_FILE = /^assets\/python\.worker-[^/]+\.js$/u;

/**
 * Run in each document before the app: records, at every step of the service worker's life the page can see, which worker controls the page and which the registration holds as installing, waiting and active, and when the update notice first shows. A script, since it runs in the page before the app does and so closes over nothing.
 */
const RECORD_FIRST_INSTALL = `(() => {
  const entries = [];
  Object.defineProperty(globalThis, "motesFirstInstall", { value: entries });
  const names = new Map();
  let registration;
  const name = (worker) => {
    if (worker === null || worker === undefined) {
      return "none";
    }
    if (!names.has(worker)) {
      names.set(worker, "worker " + String(names.size + 1));
      worker.addEventListener("statechange", () => {
        note(names.get(worker) + " is " + worker.state);
      });
    }
    return names.get(worker) + " (" + worker.state + ")";
  };
  const note = (event) => {
    entries.push({
      at: Math.round(performance.now()),
      event,
      controller: name(navigator.serviceWorker.controller),
      installing: name(registration?.installing),
      waiting: name(registration?.waiting),
      active: name(registration?.active),
    });
  };
  const watch = (found) => {
    if (found === undefined || found === registration) {
      return;
    }
    registration = found;
    note("registration seen");
    found.addEventListener("updatefound", () => {
      note("update found");
    });
  };
  const register = ServiceWorkerContainer.prototype.register;
  ServiceWorkerContainer.prototype.register = function (...args) {
    note("register called");
    Object.defineProperty(globalThis, "motesRegisterCalled", { configurable: true, value: true });
    return register.apply(this, args).then((found) => {
      watch(found);
      note("register resolved");
      return found;
    });
  };
  void navigator.serviceWorker.getRegistration().then(watch);
  note("document loaded");
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    note("controller changed");
  });
  let shown = false;
  document.addEventListener("DOMContentLoaded", () => {
    new MutationObserver(() => {
      const notice = document.querySelector('[data-testid="update-prompt"]');
      if (notice !== null && !shown) {
        shown = true;
        note("update notice shown: " + notice.textContent);
      }
    }).observe(document.body, { childList: true, subtree: true });
  });
})();`;

/** Run in the page: whether the registration has a worker installing, which a first visit's install is until the held file is answered. */
const INSTALLING =
  "navigator.serviceWorker.getRegistration().then((registration) => registration !== undefined && registration.installing !== null)";

/** One step of the record. */
interface Step {
  readonly at: number;
  readonly event: string;
  readonly controller: string;
  readonly installing: string;
  readonly waiting: string;
  readonly active: string;
}

function isStep(value: unknown): value is Step {
  return typeof value === "object" && value !== null && "event" in value && "controller" in value;
}

test("a page opened while the service worker installs for the first time offers no new version", async ({
  context,
  page,
}) => {
  test.setTimeout(TEST_MS);
  const held = precacheManifest(readFileSync(join(DIST, "sw.js"), "utf8")).find((path) =>
    HELD_FILE.test(path),
  );
  if (held === undefined) {
    throw new Error("the service worker precaches no Python worker script to hold back");
  }
  const server = await serveBuild(DIST);
  try {
    const release = server.defer(`/${held}`);
    await context.addInitScript(RECORD_FIRST_INSTALL);
    await page.goto(server.origin);
    await page.waitForFunction(INSTALLING);
    // A second page of the app opens while the first visit's worker still installs and registers it again, as a reload on a slow first visit does. The first page stays open: in WebKit, a page opened after the only page had gone was at times never answered its registration, and the install never finished.
    const again = await context.newPage();
    const diagnostics = await observe(again);
    const watch = await watchFaults(context, again, new URL(server.origin).origin);
    await diagnosedIn(diagnostics, async () => {
      await again.goto(server.origin);
      await again.waitForFunction("globalThis.motesRegisterCalled === true");
      release();
      await offlineReady(again, watch);

      const recorded: unknown = await again.evaluate("globalThis.motesFirstInstall");
      const steps = Array.isArray(recorded) ? recorded.filter(isStep) : [];
      await test.info().attach("first-install.json", {
        body: JSON.stringify(steps, undefined, 2),
        contentType: "application/json",
      });
      // A first visit has no earlier version, so no step of the install is a new version waiting.
      expect(steps.filter((step) => step.event.startsWith("update notice shown"))).toEqual([]);
      await expect(again.getByTestId("update-prompt")).toHaveCount(0);
      expect(watch.faults).toEqual({ errors: [], failed: [], foreign: [] });
    });
  } finally {
    await server.close();
  }
});
