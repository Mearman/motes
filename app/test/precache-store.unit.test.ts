import { describe, expect, it } from "vitest";
import { storePrecached } from "../src/offline/precache-store.ts";
import type { PrecacheWriter } from "../src/offline/precache-store.ts";

const KEY = "https://motes.invalid/pwa-64x64.png?__WB_REVISION__=r1";

/**
 * A cache that behaves as WebKit's does after a service worker was stopped in the middle of storing a file: a record is left for the address, `put` resolves without storing anything while it is there, and only `delete` clears it.
 */
class GhostCache implements PrecacheWriter {
  readonly stored = new Map<string, Response>();

  ghosts = new Set<string>();

  delete = async (request: string): Promise<boolean> => {
    const had = this.ghosts.delete(request) || this.stored.delete(request);

    return Promise.resolve(had);
  };

  put = async (request: string, response: Response): Promise<void> => {
    if (!this.ghosts.has(request)) {
      this.stored.set(request, response);
    }

    return Promise.resolve();
  };
}

describe("storing a precached file", () => {
  it("stores it in an empty cache", async () => {
    const cache = new GhostCache();
    await storePrecached(cache, KEY, new Response("a"));
    expect(cache.stored.has(KEY)).toBe(true);
  });

  it("stores it where an install that was stopped left a record that swallows a plain put", async () => {
    const cache = new GhostCache();
    cache.ghosts.add(KEY);
    await storePrecached(cache, KEY, new Response("a"));
    expect(cache.stored.has(KEY)).toBe(true);
  });
});
