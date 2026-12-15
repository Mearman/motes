import { describe, expect, it } from "vitest";
import { prepareOffline } from "../src/offline/offline-cache.ts";
import type { PrecacheEntry } from "../src/offline/precache-manifest.ts";
import type { CacheStore, OfflinePreparation, OfflineState } from "../src/offline/offline-cache.ts";

const CACHE = "motes-python-runtime-new";
const PREFIX = "motes-python-runtime-";
const FILES = [
  { bytes: 10, url: "https://motes.invalid/pyodide/a" },
  { bytes: 30, url: "https://motes.invalid/pyodide/b" },
];
const READS = 3;
const PRECACHE = "workbox-precache-v2-https://motes.invalid/";
const SHELL = [
  { key: "https://motes.invalid/assets/a.js", url: "https://motes.invalid/assets/a.js" },
  { key: "https://motes.invalid/assets/b.css", url: "https://motes.invalid/assets/b.css" },
  {
    key: "https://motes.invalid/index.html?__WB_REVISION__=r1",
    url: "https://motes.invalid/index.html",
  },
];

/** Cache storage held in memory, which the fake service worker writes when a file is fetched. */
class MemoryCaches implements CacheStore {
  readonly stores = new Map<string, Set<string>>();

  keys = async (): Promise<string[]> => Promise.resolve([...this.stores.keys()]);

  delete = async (name: string): Promise<boolean> => Promise.resolve(this.stores.delete(name));

  open = async (
    name: string,
  ): Promise<{ match: (url: string) => Promise<Response | undefined> }> => {
    const store = this.stores.get(name) ?? new Set<string>();
    this.stores.set(name, store);

    return Promise.resolve({
      match: async (url: string) => Promise.resolve(store.has(url) ? new Response("") : undefined),
    });
  };

  /**
   * Stores a file, as the service worker does on a fetch.
   * @param url - The file.
   */
  put(url: string): void {
    const store = this.stores.get(CACHE) ?? new Set<string>();
    store.add(url);
    this.stores.set(CACHE, store);
  }
}

/**
 * Runs a preparation against memory caches and records every state it reports.
 * @param overrides - What differs from a visit whose service worker stores every fetched file.
 * @returns The states reported, in order, and the caches.
 */
async function run(
  overrides: Partial<OfflinePreparation> & { readonly caches?: MemoryCaches },
): Promise<{ states: OfflineState[]; caches: MemoryCaches }> {
  const caches = overrides.caches ?? new MemoryCaches();
  const states: OfflineState[] = [];
  await prepareOffline({
    cache: CACHE,
    controlled: Promise.resolve(),
    fetchFile: async (url) => {
      caches.put(url);

      return Promise.resolve();
    },
    files: FILES,
    pause: async () => Promise.resolve(),
    reads: READS,
    report: (state) => {
      states.push(state);
    },
    precache: undefined,
    stalePrefix: PREFIX,
    stored: async () => Promise.resolve(undefined),
    wait: false,
    ...overrides,
    caches,
  });

  return { caches, states };
}

describe("preparing for offline use", () => {
  it("reports progress in bytes and is ready only once every file is stored", async () => {
    const { caches, states } = await run({});
    expect(states).toEqual([
      { kind: "installing" },
      { done: 0, kind: "caching", total: 40 },
      { done: 10, kind: "caching", total: 40 },
      { kind: "ready", stored: undefined },
    ]);
    expect([...(caches.stores.get(CACHE) ?? [])]).toEqual(FILES.map((file) => file.url));
  });

  it("waits for the service worker to control the page before anything else", async () => {
    let control = (): void => undefined;
    const controlled = new Promise<void>((resolve) => {
      control = resolve;
    });
    const states: OfflineState[] = [];
    const caches = new MemoryCaches();
    let fetched = 0;
    const running = run({
      caches,
      controlled,
      fetchFile: async (url) => {
        fetched += 1;
        caches.put(url);

        return Promise.resolve();
      },
      report: (state) => {
        states.push(state);
      },
    });
    // Every pending step runs before a timer fires, so anything not held back by the control has happened by then.
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
    expect(states).toEqual([{ kind: "installing" }]);
    expect(fetched).toBe(0);
    control();
    await running;
    expect(states.at(-1)?.kind).toBe("ready");
  });

  it("hands back the reason, and caches nothing, when the service worker fails to install", async () => {
    const caches = new MemoryCaches();
    const states: OfflineState[] = [];
    const outcome = await prepareOffline({
      cache: CACHE,
      caches,
      controlled: Promise.reject(new Error("the service worker failed to install")),
      fetchFile: async () => Promise.reject(new Error("nothing is fetched")),
      files: FILES,
      pause: async () => Promise.resolve(),
      precache: undefined,
      reads: READS,
      report: (state) => {
        states.push(state);
      },
      stalePrefix: PREFIX,
      stored: async () => Promise.resolve(undefined),
      wait: false,
    });
    expect(outcome).toEqual({
      kind: "not-installed",
      message: "the service worker failed to install",
    });
    expect(states).toEqual([{ kind: "installing" }]);
    expect(caches.stores.size).toBe(0);
  });

  it("fails rather than reporting ready when the service worker never stores a fetched file", async () => {
    const { states } = await run({ fetchFile: async () => Promise.resolve() });
    expect(states.at(-1)).toEqual({
      kind: "failed",
      message: `${FILES[0]?.url ?? ""} was fetched but not stored`,
    });
  });

  it("reads a file back until the service worker has stored it", async () => {
    const caches = new MemoryCaches();
    let pending: string | undefined;
    const { states } = await run({
      caches,
      fetchFile: async (url) => {
        pending = url;

        return Promise.resolve();
      },
      pause: async () => {
        if (pending !== undefined) {
          caches.put(pending);
        }

        return Promise.resolve();
      },
    });
    expect(states.at(-1)?.kind).toBe("ready");
  });

  it("reports a failed fetch with its reason", async () => {
    const { states } = await run({
      fetchFile: async () => Promise.reject(new Error("offline")),
    });
    expect(states.at(-1)).toEqual({ kind: "failed", message: "offline" });
  });

  it("waits for the user while the browser asks to save data, and fetches nothing", async () => {
    let fetched = 0;
    const { states } = await run({
      fetchFile: async () => {
        fetched += 1;

        return Promise.resolve();
      },
      wait: true,
    });
    expect(states).toEqual([{ kind: "installing" }, { kind: "deferred" }]);
    expect(fetched).toBe(0);
  });

  it("is ready at once when everything is cached, even while saving data", async () => {
    const caches = new MemoryCaches();
    for (const file of FILES) {
      caches.put(file.url);
    }
    const { states } = await run({ caches, wait: true });
    expect(states).toEqual([{ kind: "installing" }, { kind: "ready", stored: undefined }]);
  });

  it("deletes the caches of an earlier Python runtime and keeps every other cache", async () => {
    const caches = new MemoryCaches();
    caches.stores.set(`${PREFIX}old`, new Set());
    caches.stores.set("workbox-precache-v2", new Set());
    await run({ caches });
    expect([...caches.stores.keys()].sort()).toEqual([CACHE, "workbox-precache-v2"]);
  });
  describe("the shell the service worker precaches", () => {
    /** The memory caches with the precache holding the given entries of the shell. */
    function withPrecache(held: readonly PrecacheEntry[]): MemoryCaches {
      const caches = new MemoryCaches();
      caches.stores.set(PRECACHE, new Set(held.map((entry) => entry.key)));

      return caches;
    }

    it("is not ready, and says which file is missing, while an entry of the shell was never stored", async () => {
      const caches = withPrecache(SHELL.slice(0, 2));
      const { states } = await run({
        caches,
        precache: {
          cache: PRECACHE,
          entries: async () => Promise.resolve(SHELL),
          restore: async () => Promise.resolve(),
        },
      });
      expect(states.some((state) => state.kind === "ready")).toBe(false);
      expect(states.at(-1)).toEqual({
        kind: "failed",
        message: `${SHELL[2]?.url ?? ""} was not stored in the app's cache`,
      });
    });

    it("stores the entries the install lost, under the keys the service worker reads, and is then ready", async () => {
      const caches = withPrecache([SHELL[0] ?? { key: "", url: "" }]);
      const restored: string[] = [];
      const { states } = await run({
        caches,
        precache: {
          cache: PRECACHE,
          entries: async () => Promise.resolve(SHELL),
          restore: async (entry: PrecacheEntry) => {
            restored.push(entry.url);
            caches.stores.get(PRECACHE)?.add(entry.key);

            return Promise.resolve();
          },
        },
      });
      expect(restored).toEqual([SHELL[1]?.url, SHELL[2]?.url]);
      expect(states.at(-1)?.kind).toBe("ready");
    });

    it("restores nothing and reaches the Python runtime when every entry is stored", async () => {
      const caches = withPrecache(SHELL);
      let restored = 0;
      const { states } = await run({
        caches,
        precache: {
          cache: PRECACHE,
          entries: async () => Promise.resolve(SHELL),
          restore: async () => {
            restored += 1;

            return Promise.resolve();
          },
        },
      });
      expect(restored).toBe(0);
      expect(states.at(-1)?.kind).toBe("ready");
    });
  });
});
