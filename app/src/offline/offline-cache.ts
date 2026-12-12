import type { PythonRuntimeAddress } from "../runtime/python-files.ts";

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
  /** Fetching the Python runtime failed, so Python would not run offline. */
  | { readonly kind: "failed"; readonly message: string };

/** The parts of the Cache Storage API the preparation reads; it never writes a cache itself. */
export interface CacheStore {
  keys: () => Promise<string[]>;
  delete: (name: string) => Promise<boolean>;
  open: (name: string) => Promise<{ match: (url: string) => Promise<Response | undefined> }>;
}

/** What preparing for offline use reads and where it reports. */
export interface OfflinePreparation {
  /** Settles once a service worker controls the page. It is active only after caching every file of the shell, and it claims the page as it activates. */
  readonly controlled: Promise<unknown>;
  readonly caches: CacheStore;
  /** The cache the service worker serves the Python runtime from, and stores each file of it in as the file is first fetched. */
  readonly cache: string;
  /** The prefix every Python runtime cache's name starts with; the others with it hold an earlier runtime and are deleted. */
  readonly stalePrefix: string;
  readonly files: readonly PythonRuntimeAddress[];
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
 * Makes the app work offline after one visit: waits for the service worker to cache the shell and control the page, deletes the caches of an earlier Python runtime, then fetches every Python runtime file its cache lacks, one after another, through the service worker, which stores each in that cache as the Python worker's own request would, reporting progress in bytes. Reports `ready` only once every file reads back from the cache.
 * @param preparation - What it reads and where it reports.
 * @returns Settles when it has reported its last state.
 */
export async function prepareOffline(preparation: OfflinePreparation): Promise<void> {
  const { cache: name, caches, files, report } = preparation;
  report({ kind: "installing" });
  await preparation.controlled;
  const stale = (await caches.keys()).filter(
    (key) => key.startsWith(preparation.stalePrefix) && key !== name,
  );
  await Promise.all(stale.map(async (key) => caches.delete(key)));
  const stored = async (file: PythonRuntimeAddress): Promise<boolean> =>
    (await (await caches.open(name)).match(file.url)) !== undefined;
  const present = await Promise.all(files.map(stored));
  const missing = files.filter((_, index) => present[index] !== true);
  if (missing.length > 0 && preparation.wait) {
    report({ kind: "deferred" });

    return;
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
    report({ kind: "failed", message: error instanceof Error ? error.message : String(error) });

    return;
  }
  report({ kind: "ready", stored: await preparation.stored() });
}
