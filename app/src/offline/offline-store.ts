import { useSyncExternalStore } from "react";
import { pythonRuntimeAddresses } from "../runtime/python-files.ts";
import { installWithRetries } from "./install-retry.ts";
import { prepareOffline } from "./offline-cache.ts";
import type { OfflineState, ShellPrecache } from "./offline-cache.ts";
import { PYTHON_CACHE_PREFIX, SERVICE_WORKER_FILE } from "./paths.ts";
import { precacheEntries } from "./precache-manifest.ts";
import type { PrecacheEntry } from "./precache-manifest.ts";
import { storePrecached } from "./precache-store.ts";
import { installFailure, onInstallFailure, registerAgain } from "./service-worker.ts";

/** The pause between reads of a file the service worker is still storing, and how many reads it gets: about ten seconds in all, far longer than a cache write takes. */
const READ_PAUSE_MS = 100;
const READS = 100;

let state: OfflineState = { kind: "installing" };
let running: Promise<boolean> | undefined;
const listeners = new Set<() => void>();

/** Whether the service worker installed on the last attempt, so a retry that follows a failure to install registers it again. */
let installed = true;

async function wait(milliseconds: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, milliseconds);
  });
}

function report(next: OfflineState): void {
  state = next;
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
  };
}

/**
 * Whether the browser asks pages to save data, as on a metered connection or with a data saver turned on.
 * @returns True when it does.
 */
function savesData(): boolean {
  // `navigator.connection` is in Chromium only, so it is read as unknown and narrowed.
  if (!("connection" in navigator)) {
    return false;
  }
  const connection: unknown = navigator.connection;

  return (
    typeof connection === "object" &&
    connection !== null &&
    "saveData" in connection &&
    connection.saveData === true
  );
}

/**
 * Settles once a service worker controls the page: at once on a later visit, and on the first once the new worker has cached the shell, activated and claimed the page. Rejects when the service worker fails to install or register, which would otherwise leave the page waiting for ever.
 * @returns Settles when the page is controlled.
 * @throws Error when the service worker failed to install or register.
 */
async function controlled(): Promise<void> {
  if (navigator.serviceWorker.controller !== null) {
    return;
  }
  const failed = installFailure();
  if (failed !== undefined) {
    throw new Error(failed);
  }
  const done = new AbortController();
  try {
    await new Promise<void>((resolve, reject) => {
      navigator.serviceWorker.addEventListener(
        "controllerchange",
        () => {
          resolve();
        },
        { once: true, signal: done.signal },
      );
      onInstallFailure((message) => {
        reject(new Error(message));
      }, done.signal);
    });
  } finally {
    done.abort();
  }
}

/**
 * Fetches a file through the service worker and reads its whole body, so the service worker has the whole response to store.
 * @param url - The file.
 * @throws Error when the server does not answer with the file.
 */
async function fetchFile(url: string): Promise<void> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`${url} answered ${String(response.status)}`);
  }
  await response.arrayBuffer();
}

/** The address of the service worker's script, whose precache manifest names the files of the shell. */
function serviceWorkerAddress(): string {
  return new URL(`${import.meta.env.BASE_URL}${SERVICE_WORKER_FILE}`, location.href).href;
}

/**
 * The service worker's precache of the shell: the files its build lists, in the cache Workbox names after the scope.
 * @returns The precache to check.
 */
function shellPrecache(): ShellPrecache {
  const script = serviceWorkerAddress();
  // Workbox names its precache after the service worker's scope, which is the base.
  const cache = `workbox-precache-v2-${new URL(import.meta.env.BASE_URL, location.href).href}`;

  return {
    cache,
    entries: async () => {
      // The script is never cached, so the build it names is the deployed one; read past the HTTP cache all the same, so an earlier visit's copy is not the manifest.
      const response = await fetch(script, { cache: "no-store" });
      if (!response.ok) {
        throw new Error(`${script} answered ${String(response.status)}`);
      }

      return precacheEntries(await response.text(), script);
    },
    restore: async (entry: PrecacheEntry) => {
      // Past the HTTP cache, which may hold the partial or failed response that cost the install this file.
      const response = await fetch(entry.url, { cache: "reload" });
      if (!response.ok) {
        throw new Error(`${entry.url} answered ${String(response.status)}`);
      }
      await storePrecached(await caches.open(cache), entry.key, response);
    },
  };
}

async function storedBytes(): Promise<number | undefined> {
  // Browsers without the Storage API's estimate still work offline; the status then leaves the size out.
  if (!("storage" in navigator) || !("estimate" in navigator.storage)) {
    return undefined;
  }

  return (await navigator.storage.estimate()).usage;
}

/**
 * Starts making the app work offline, once per page unless the last attempt stopped: caching the Python runtime in the background, through the service worker, once it has cached the shell and controls the page. While the browser asks to save data the runtime is fetched only when `anyway` is set, which the user's own request does.
 * @param anyway - Fetch the Python runtime even when the browser asks to save data.
 */
export function startOffline(anyway: boolean): void {
  if (running !== undefined && state.kind !== "deferred" && state.kind !== "failed") {
    return;
  }
  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) {
    report({ kind: "unsupported" });

    return;
  }
  // A page that no service worker controlled when it loaded is on a first install, whose precache is checked; a later visit may be offline, when the precache cannot be compared with the build.
  const firstInstall = navigator.serviceWorker.controller === null;
  const reinstallFirst = state.kind === "failed" && !installed;
  running = installWithRetries(
    {
      attempt: async () =>
        prepareOffline({
          cache: __MOTES_PYTHON_RUNTIME__.cache,
          caches,
          controlled: controlled(),
          fetchFile,
          files: pythonRuntimeAddresses(),
          precache: firstInstall ? shellPrecache() : undefined,
          pause: async () => wait(READ_PAUSE_MS),
          reads: READS,
          report,
          stalePrefix: PYTHON_CACHE_PREFIX,
          stored: storedBytes,
          wait: !anyway && savesData(),
        }),
      pause: wait,
      reinstall: registerAgain,
      report,
    },
    reinstallFirst,
  ).then((ok) => {
    installed = ok;

    return ok;
  });
}

/**
 * How far the app is from working offline, updated as the caching runs.
 * @returns The current state.
 */
export function useOfflineState(): OfflineState {
  return useSyncExternalStore(subscribe, () => state);
}
