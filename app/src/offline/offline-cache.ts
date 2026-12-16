import type { PythonRuntimeAddress } from "../runtime/python-files.ts";
import type { PrecacheEntry } from "./precache-manifest.ts";

/** How far the app is from working offline. */
export type OfflineState =
  /** No service worker can run here: the development server, or a browser without them. */
  | { readonly kind: "unsupported" }
  /** The service worker is installing, which caches the app's shell, and taking control of the page. */
  | { readonly kind: "installing" }
  /** The shell is cached and the Python runtime is being fetched into its cache. */
  | { readonly kind: "caching"; readonly done: number; readonly total: number }
  /** Everything the app requests is cached: every page, the engine, the editor and Python. */
  | { readonly kind: "ready"; readonly stored: number | undefined }
  /** The shell is cached, but the Python runtime is not fetched while the browser asks to save data. */
  | { readonly kind: "deferred" }
  /** An attempt stopped short: the service worker did not install, or a file of the shell or of the Python runtime could not be cached. The app tries again by itself, after a pause that grows with each failure, keeping every file already cached. */
  | {
      readonly kind: "retrying";
      readonly message: string;
      /** The attempt that failed, counting from one. */
      readonly attempt: number;
      /** How many attempts the app makes before it stops and leaves the retry to the user. */
      readonly attempts: number;
    }
  /** Installing the service worker or caching a file of the shell or of the Python runtime failed on every attempt and the app has stopped trying, so the app would not work offline. */
  | { readonly kind: "failed"; readonly message: string };

/** How a preparation ended when it did not report its own final state. */
export type PreparationOutcome =
  /** It reported `ready` or `deferred` itself. */
  | { readonly kind: "finished" }
  /** The service worker controls the page, but a file of the shell or of the Python runtime could not be fetched or stored, as when the server answers an error while a deployment settles. The files it stored stay cached, so another attempt fetches only the rest. */
  | { readonly kind: "not-cached"; readonly message: string }
  /** The service worker never took control of the page because it failed to install or to register, so nothing was cached and nothing was reported. */
  | { readonly kind: "not-installed"; readonly message: string };

/** The parts of the Cache Storage API the preparation reads; it never writes a cache itself. */
export interface CacheStore {
  keys: () => Promise<string[]>;
  delete: (name: string) => Promise<boolean>;
  open: (name: string) => Promise<{ match: (url: string) => Promise<Response | undefined> }>;
}

/** The service worker's precache of the app's shell, which a first install can leave short of files. */
export interface ShellPrecache {
  /** The name of the cache Workbox precaches the shell into. */
  readonly cache: string;
  /** Reads the files the build's service worker precaches. */
  readonly entries: () => Promise<readonly PrecacheEntry[]>;
  /** Fetches a file from the network and stores it in the precache under its key, as the install would have. */
  readonly restore: (entry: PrecacheEntry) => Promise<void>;
}

/** What preparing for offline use reads and where it reports. */
export interface OfflinePreparation {
  /** Settles once a service worker controls the page, and rejects with the reason when the service worker fails to install or register. It is active only after caching every file of the shell, and it claims the page as it activates. */
  readonly controlled: Promise<unknown>;
  readonly caches: CacheStore;
  /** The cache the service worker serves the Python runtime from, and stores each file of it in as the file is first fetched. */
  readonly cache: string;
  /** The prefix every Python runtime cache's name starts with; the others with it hold an earlier runtime and are deleted. */
  readonly stalePrefix: string;
  readonly files: readonly PythonRuntimeAddress[];
  /** The shell's precache to check once the service worker controls the page, or nothing when the page was already controlled when it loaded, which is a later visit that may be offline. A failed install is retried and can leave a cache with files missing, which would be found only when the network is gone. */
  readonly precache: ShellPrecache | undefined;
  /** Fetches a file through the service worker, settling once its whole body has arrived. */
  readonly fetchFile: (url: string) => Promise<void>;
  /** Settles after a pause, between reads of a cache the service worker is still writing. */
  readonly pause: () => Promise<void>;
  /** How many times to read a fetched file back before deciding the service worker did not store it. */
  readonly reads: number;
  /** Whether to wait for the user before fetching the Python runtime: the browser asks to save data, and the user has not asked for it anyway. */
  readonly wait: boolean;
  /** The bytes the origin stores, when the browser says. */
  readonly stored: () => Promise<number | undefined>;
  readonly report: (state: OfflineState) => void;
}

/**
 * Checks that every file the service worker precaches is in its cache, and stores the ones the install lost.
 * @param preparation - What it reads and writes through.
 * @returns The address of the first file that still is not stored, or nothing when the whole shell is.
 * @throws Error when a missing file cannot be fetched.
 */
async function restoreShell(preparation: OfflinePreparation): Promise<string | undefined> {
  const { precache } = preparation;
  if (precache === undefined) {
    return undefined;
  }
  const cache = await preparation.caches.open(precache.cache);
  const entries = await precache.entries();
  const held = await Promise.all(
    entries.map(async (entry) => (await cache.match(entry.key)) !== undefined),
  );
  const lost = entries.filter((_, index) => held[index] !== true);
  await Promise.all(lost.map(precache.restore));
  const restored = await Promise.all(
    lost.map(async (entry) => (await cache.match(entry.key)) !== undefined),
  );

  return lost.find((_, index) => restored[index] !== true)?.url;
}

/**
 * Makes the app work offline after one visit: waits for the service worker to cache the shell and control the page, deletes the caches of an earlier Python runtime, then fetches every Python runtime file its cache lacks, one after another, through the service worker, which stores each in that cache as the Python worker's own request would, reporting progress in bytes. Reports `ready` only once every file of the shell's precache and of the Python runtime reads back from its cache, storing any file of the shell the install lost.
 * @param preparation - What it reads and where it reports.
 * @returns Settles when it has reported its last state, or with the reason the service worker failed to install or a file could not be cached, which it leaves to the caller to report or retry.
 */
export async function prepareOffline(preparation: OfflinePreparation): Promise<PreparationOutcome> {
  const { cache: name, caches, files, report } = preparation;
  report({ kind: "installing" });
  try {
    await preparation.controlled;
  } catch (error) {
    return {
      kind: "not-installed",
      message: error instanceof Error ? error.message : String(error),
    };
  }
  const stale = (await caches.keys()).filter(
    (key) => key.startsWith(preparation.stalePrefix) && key !== name,
  );
  await Promise.all(stale.map(async (key) => caches.delete(key)));
  try {
    const lost = await restoreShell(preparation);
    if (lost !== undefined) {
      return { kind: "not-cached", message: `${lost} was not stored in the app's cache` };
    }
  } catch (error) {
    return { kind: "not-cached", message: error instanceof Error ? error.message : String(error) };
  }
  const stored = async (file: PythonRuntimeAddress): Promise<boolean> =>
    (await (await caches.open(name)).match(file.url)) !== undefined;
  const present = await Promise.all(files.map(stored));
  const missing = files.filter((_, index) => present[index] !== true);
  if (missing.length > 0 && preparation.wait) {
    report({ kind: "deferred" });

    return { kind: "finished" };
  }
  const total = files.reduce((sum, file) => sum + file.bytes, 0);
  let done = total - missing.reduce((sum, file) => sum + file.bytes, 0);
  // The service worker stores a response after handing it over, so a fetched file is read back until it is there.
  const settled = async (file: PythonRuntimeAddress, left: number): Promise<boolean> => {
    if (await stored(file)) {
      return true;
    }
    if (left === 0) {
      return false;
    }
    await preparation.pause();

    return settled(file, left - 1);
  };
  try {
    // One file after another, so progress moves in order and a slow connection is not split many ways.
    await missing.reduce(async (previous, file) => {
      await previous;
      report({ done, kind: "caching", total });
      await preparation.fetchFile(file.url);
      if (!(await settled(file, preparation.reads))) {
        throw new Error(`${file.url} was fetched but not stored`);
      }
      done += file.bytes;
    }, Promise.resolve());
  } catch (error) {
    return { kind: "not-cached", message: error instanceof Error ? error.message : String(error) };
  }
  report({ kind: "ready", stored: await preparation.stored() });

  return { kind: "finished" };
}
