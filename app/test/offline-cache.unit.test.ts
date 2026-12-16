import { describe, expect, it } from "vitest";
import { INSTALL_ATTEMPTS, installWithRetries } from "../src/offline/install-retry.ts";
import { prepareOffline } from "../src/offline/offline-cache.ts";
import type { PrecacheEntry } from "../src/offline/precache-manifest.ts";
import type {
  CacheStore,
  OfflinePreparation,
  OfflineState,
  PreparationOutcome,
} from "../src/offline/offline-cache.ts";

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
 * @returns The states reported, in order, how the preparation ended and the caches.
 */
async function run(
  overrides: Partial<OfflinePreparation> & { readonly caches?: MemoryCaches },
): Promise<{ states: OfflineState[]; outcome: PreparationOutcome; caches: MemoryCaches }> {
  const caches = overrides.caches ?? new MemoryCaches();
  const states: OfflineState[] = [];
  const outcome = await prepareOffline(
    preparation(overrides, caches, (state) => {
      states.push(state);
    }),
  );

  return { caches, outcome, states };
}

/**
 * A preparation against memory caches whose service worker stores every fetched file, with the given differences.
 * @param overrides - What differs from that visit.
 * @param caches - The caches it reads and the fake service worker writes.
 * @param report - Receives every state it reports.
 * @returns The preparation.
 */
function preparation(
  overrides: Partial<OfflinePreparation>,
  caches: MemoryCaches,
  report: (state: OfflineState) => void,
): OfflinePreparation {
  return {
    cache: CACHE,
    controlled: Promise.resolve(),
    fetchFile: async (url) => {
      caches.put(url);

      return Promise.resolve();
    },
    files: FILES,
    pause: async () => Promise.resolve(),
    reads: READS,
    report,
    precache: undefined,
    stalePrefix: PREFIX,
    stored: async () => Promise.resolve(undefined),
    wait: false,
    ...overrides,
    caches,
  };
}

/**
 * The memory caches with the precache holding the given entries of the shell.
 * @param held - The entries the precache holds.
 * @returns The caches.
 */
function withPrecache(held: readonly PrecacheEntry[]): MemoryCaches {
  const caches = new MemoryCaches();
  caches.stores.set(PRECACHE, new Set(held.map((entry) => entry.key)));

  return caches;
}

/** What retrying a preparation did. */
interface Retried {
  readonly states: OfflineState[];
  readonly caches: MemoryCaches;
  /** How many times the service worker was registered again. */
  readonly reinstalls: number;
  /** Whether the retry ended with the service worker installed. */
  readonly installed: boolean;
}

/**
 * Runs preparations against memory caches through the install retry, as the page does, with no real pauses.
 * @param overrides - What differs from a visit whose service worker stores every fetched file.
 * @returns What the retry did.
 */
async function retried(
  overrides: Partial<OfflinePreparation> & { readonly caches?: MemoryCaches },
): Promise<Retried> {
  const caches = overrides.caches ?? new MemoryCaches();
  const states: OfflineState[] = [];
  const report = (state: OfflineState): void => {
    states.push(state);
  };
  let reinstalls = 0;
  const installed = await installWithRetries(
    {
      attempt: async () => prepareOffline(preparation(overrides, caches, report)),
      pause: async () => Promise.resolve(),
      reinstall: async () => {
        reinstalls += 1;

        return Promise.resolve();
      },
      report,
    },
    false,
  );

  return { caches, installed, reinstalls, states };
}

/**
 * The message a fetch of a file that the server refused gives.
 * @param url - The file.
 * @returns The message.
 */
function refusal(url: string): string {
  return `${url} answered 503`;
}

/**
 * A fetch that answers a server error the first time it is asked for one file, as a server still settling after a deployment can, and otherwise stores what it fetches as the service worker does.
 * @param caches - Where the fake service worker stores fetched files.
 * @param refused - The file refused once.
 * @returns The fetch, and how many times each file was asked for.
 */
function refusingOnce(
  caches: MemoryCaches,
  refused: string,
): { readonly fetchFile: (url: string) => Promise<void>; readonly asked: Map<string, number> } {
  const asked = new Map<string, number>();

  return {
    asked,
    fetchFile: async (url) => {
      const count = (asked.get(url) ?? 0) + 1;
      asked.set(url, count);
      if (url === refused && count === 1) {
        return Promise.reject(new Error(refusal(url)));
      }
      caches.put(url);

      return Promise.resolve();
    },
  };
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
    const { caches, outcome, states } = await run({
      controlled: Promise.reject(new Error("the service worker failed to install")),
      fetchFile: async () => Promise.reject(new Error("nothing is fetched")),
    });
    expect(outcome).toEqual({
      kind: "not-installed",
      message: "the service worker failed to install",
    });
    expect(states).toEqual([{ kind: "installing" }]);
    expect(caches.stores.size).toBe(0);
  });

  it("hands back the file rather than reporting ready when the service worker never stores a fetched file", async () => {
    const { outcome, states } = await run({ fetchFile: async () => Promise.resolve() });
    expect(states.some((state) => state.kind === "ready")).toBe(false);
    expect(outcome).toEqual({
      kind: "not-cached",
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

  it("hands back a failed fetch with its reason, for the caller to retry or report", async () => {
    const { outcome, states } = await run({
      fetchFile: async () => Promise.reject(new Error("offline")),
    });
    expect(states.some((state) => state.kind === "ready" || state.kind === "failed")).toBe(false);
    expect(outcome).toEqual({ kind: "not-cached", message: "offline" });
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
    it("is not ready, and says which file is missing, while an entry of the shell was never stored", async () => {
      const caches = withPrecache(SHELL.slice(0, 2));
      const { outcome, states } = await run({
        caches,
        precache: {
          cache: PRECACHE,
          entries: async () => Promise.resolve(SHELL),
          restore: async () => Promise.resolve(),
        },
      });
      expect(states.some((state) => state.kind === "ready")).toBe(false);
      expect(outcome).toEqual({
        kind: "not-cached",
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

describe("retrying a preparation that a server error cut short", () => {
  const second = FILES[1]?.url ?? "";

  it("fetches a Python runtime file again after the server refused it once, without registering the service worker again, and is then ready", async () => {
    const caches = new MemoryCaches();
    const { asked, fetchFile } = refusingOnce(caches, second);
    const { installed, reinstalls, states } = await retried({ caches, fetchFile });
    expect(states).toContainEqual({
      attempt: 1,
      attempts: INSTALL_ATTEMPTS,
      kind: "retrying",
      message: refusal(second),
    });
    expect(states.at(-1)?.kind).toBe("ready");
    expect(reinstalls).toBe(0);
    expect(installed).toBe(true);
    // The file the first attempt stored is not fetched again.
    expect(asked.get(FILES[0]?.url ?? "")).toBe(1);
    expect([...(caches.stores.get(CACHE) ?? [])].sort()).toEqual(FILES.map((file) => file.url));
  });

  it("stops with the server's refusal once every attempt has failed, and leaves the installed service worker registered", async () => {
    let fetches = 0;
    const { installed, reinstalls, states } = await retried({
      fetchFile: async (url) => {
        fetches += 1;

        return Promise.reject(new Error(refusal(url)));
      },
    });
    expect(fetches).toBe(INSTALL_ATTEMPTS);
    expect(states.at(-1)).toEqual({ kind: "failed", message: refusal(FILES[0]?.url ?? "") });
    expect(reinstalls).toBe(0);
    expect(installed).toBe(true);
  });

  it("restores a file of the shell again after the server refused it once, and is then ready", async () => {
    const caches = withPrecache(SHELL.slice(0, 2));
    const lost = SHELL[2] ?? { key: "", url: "" };
    let refused = false;
    const { reinstalls, states } = await retried({
      caches,
      precache: {
        cache: PRECACHE,
        entries: async () => Promise.resolve(SHELL),
        restore: async (entry: PrecacheEntry) => {
          if (!refused) {
            refused = true;

            return Promise.reject(new Error(refusal(entry.url)));
          }
          caches.stores.get(PRECACHE)?.add(entry.key);

          return Promise.resolve();
        },
      },
    });
    expect(states).toContainEqual(
      expect.objectContaining({ kind: "retrying", message: refusal(lost.url) }),
    );
    expect(states.at(-1)?.kind).toBe("ready");
    expect(reinstalls).toBe(0);
  });

  it("reads the shell's manifest again after the server refused it once, and is then ready", async () => {
    const caches = withPrecache(SHELL);
    const script = "https://motes.invalid/sw.js";
    let refused = false;
    const { reinstalls, states } = await retried({
      caches,
      precache: {
        cache: PRECACHE,
        entries: async () => {
          if (!refused) {
            refused = true;

            return Promise.reject(new Error(refusal(script)));
          }

          return Promise.resolve(SHELL);
        },
        restore: async () => Promise.resolve(),
      },
    });
    expect(states).toContainEqual(
      expect.objectContaining({ kind: "retrying", message: refusal(script) }),
    );
    expect(states.at(-1)?.kind).toBe("ready");
    expect(reinstalls).toBe(0);
  });
});
