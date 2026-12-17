import { describe, expect, it } from "vitest";
import {
  CONSECUTIVE_ROUNDS,
  INTERVAL_MS,
  MAX_ROUNDS,
  SETTLE_ALLOWANCE_MS,
  awaitLiveSite,
  liveSiteFiles,
  type Fetched,
  type Outcome,
} from "../scripts/live-site-ready.ts";

const SITE = "https://example.com/motes/";
const BUILD = "a".repeat(40);
const OTHER_BUILD = "b".repeat(40);
const RUNTIME = [
  { name: "pyodide.asm.wasm" },
  { name: "motes-0.1.0-pyemscripten_2025_0_wasm32.whl" },
];
const WHEEL_URL = `${SITE}pyodide/motes-0.1.0-pyemscripten_2025_0_wasm32.whl`;

/** What the fake host answers a path with in a round (counted from 1), as a status and, for the version file, the build it names. */
type Answer = (url: string, round: number) => { readonly status: number; readonly build?: string };

/**
 * Runs the poll against a fake host.
 * @param answer - What the host answers each request with.
 * @returns The outcome, the requests made and the sleeps taken.
 */
async function poll(
  answer: Answer,
): Promise<{ outcome: Outcome; requests: readonly string[]; sleeps: readonly number[] }> {
  const files = liveSiteFiles(RUNTIME);
  const requests: string[] = [];
  const sleeps: number[] = [];
  const outcome = await awaitLiveSite({
    expectedBuild: BUILD,
    fetchFile: (url): Promise<Fetched> => {
      requests.push(url);
      const round = Math.floor((requests.length - 1) / files.length) + 1;
      const { build, status } = answer(url, round);

      return Promise.resolve({
        build,
        status,
      });
    },
    files,
    site: SITE,
    sleep: (ms) => {
      sleeps.push(ms);

      return Promise.resolve();
    },
  });

  return { outcome, requests, sleeps };
}

const served: Answer = (url) =>
  url.endsWith("version.json") ? { build: BUILD, status: 200 } : { status: 200 };

describe("the files a live site must serve", () => {
  it("are the document, the version file, the service worker and every file of the Python runtime", () => {
    expect(liveSiteFiles(RUNTIME)).toEqual([
      "",
      "version.json",
      "sw.js",
      "pyodide/pyodide.asm.wasm",
      "pyodide/motes-0.1.0-pyemscripten_2025_0_wasm32.whl",
    ]);
  });
});

describe("the bounds of the wait", () => {
  it("cover the settling allowance and the consecutive rounds that follow it", () => {
    expect(MAX_ROUNDS * INTERVAL_MS).toBeGreaterThanOrEqual(
      SETTLE_ALLOWANCE_MS + CONSECUTIVE_ROUNDS * INTERVAL_MS,
    );
    expect(CONSECUTIVE_ROUNDS).toBeGreaterThan(1);
  });
});

describe("waiting for the live site", () => {
  it("passes after the required consecutive rounds when every file answers 200 with the expected build", async () => {
    const { outcome, requests, sleeps } = await poll(served);
    expect(outcome.ok).toBe(true);
    expect(requests).toHaveLength(CONSECUTIVE_ROUNDS * liveSiteFiles(RUNTIME).length);
    expect(sleeps).toEqual(Array.from({ length: CONSECUTIVE_ROUNDS - 1 }, () => INTERVAL_MS));
  });

  it("waits through a 503 and passes once the files answer 200 for the consecutive rounds", async () => {
    const { outcome, sleeps } = await poll((url, round) =>
      round <= 2 && url === WHEEL_URL ? { status: 503 } : served(url, round),
    );
    expect(outcome.ok).toBe(true);
    expect(sleeps).toHaveLength(2 + CONSECUTIVE_ROUNDS - 1);
  });

  it("starts the run of consecutive rounds again after a 503 in the middle of it", async () => {
    const { outcome, sleeps } = await poll((url, round) =>
      round === 2 && url === SITE ? { status: 503 } : served(url, round),
    );
    expect(outcome.ok).toBe(true);
    expect(sleeps).toHaveLength(1 + CONSECUTIVE_ROUNDS);
  });

  it("fails with the last status seen when a file keeps answering 503, after exactly the bounded rounds", async () => {
    const { outcome, requests, sleeps } = await poll((url, round) =>
      url === WHEEL_URL ? { status: 503 } : served(url, round),
    );
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.reason).toContain(WHEEL_URL);
      expect(outcome.reason).toContain("503");
      expect(outcome.reason).toContain(String(MAX_ROUNDS));
    }
    expect(requests).toHaveLength(MAX_ROUNDS * liveSiteFiles(RUNTIME).length);
    expect(sleeps).toHaveLength(MAX_ROUNDS - 1);
  });

  it("waits while the version file names another build, then fails naming both", async () => {
    const { outcome, sleeps } = await poll((url, round) =>
      url.endsWith("version.json") ? { build: OTHER_BUILD, status: 200 } : served(url, round),
    );
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.reason).toContain(OTHER_BUILD);
      expect(outcome.reason).toContain(BUILD);
    }
    expect(sleeps).toHaveLength(MAX_ROUNDS - 1);
  });

  it("passes when the expected build arrives after another has been served", async () => {
    const { outcome } = await poll((url, round) =>
      url.endsWith("version.json")
        ? { build: round <= 3 ? OTHER_BUILD : BUILD, status: 200 }
        : served(url, round),
    );
    expect(outcome.ok).toBe(true);
  });

  it("counts an unreachable host as a failing round and reports it", async () => {
    const outcome = await awaitLiveSite({
      expectedBuild: BUILD,
      fetchFile: () => Promise.reject(new Error("connect ECONNREFUSED")),
      files: liveSiteFiles(RUNTIME),
      site: SITE,
      sleep: () => Promise.resolve(),
    });
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.reason).toContain("ECONNREFUSED");
    }
  });
});
