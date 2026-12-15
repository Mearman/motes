import { describe, expect, it } from "vitest";
import { precacheEntries } from "../src/offline/precache-manifest.ts";

const SCRIPT = "https://motes.invalid/motes/sw.js";

describe("reading the service worker's precache manifest", () => {
  it("resolves each path against the script and keys a revisioned file by its revision", () => {
    const source =
      'precacheAndRoute([{url:"index.html",revision:"r1"},{url:"assets/a-1.js",revision:null}],{})';
    expect(precacheEntries(source, SCRIPT)).toEqual([
      {
        key: "https://motes.invalid/motes/index.html?__WB_REVISION__=r1",
        url: "https://motes.invalid/motes/index.html",
      },
      {
        key: "https://motes.invalid/motes/assets/a-1.js",
        url: "https://motes.invalid/motes/assets/a-1.js",
      },
    ]);
  });

  it("finds nothing in a script that precaches nothing", () => {
    expect(precacheEntries("self.skipWaiting()", SCRIPT)).toEqual([]);
  });
});
