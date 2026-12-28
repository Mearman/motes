import { describe, expect, it } from "vitest";
import {
  CONSECUTIVE_ROUNDS,
  INTERVAL_MS,
  MAX_ROUNDS,
  SETTLE_ALLOWANCE_MS,
  awaitLiveSite,
  checkLiveSite,
  liveSiteFiles,
  type Fetched,
  type Outcome,
  type Verdict,
} from "../scripts/live-site-ready.ts";

const SITE = "https://example.com/motes/";
const COMMIT_DIGITS = 40;
const BUILD = "a".repeat(COMMIT_DIGITS);
const OTHER_BUILD = "b".repeat(COMMIT_DIGITS);
/** A build made from a commit that descends from `BUILD`'s. */
const LATER_BUILD = "c".repeat(COMMIT_DIGITS);
/** The rounds a host answers 503 in before it settles in the tests that wait it out. */
const SETTLING_ROUNDS = 2;
const WRONG_BUILD_ROUNDS = 3;
const RUNTIME = [
  { name: "pyodide.asm.wasm" },
  { name: "motes-0.1.0-pyemscripten_2025_0_wasm32.whl" },
];
/** The script the page starts with, which the service worker precaches and nothing else of the wait names. */
const ENTRY_SCRIPT = "assets/index-AAAA1111.js";
const WORKER_SOURCE = `self.__precacheAndRoute([{url:"${ENTRY_SCRIPT}",revision:"${"d".repeat(COMMIT_DIGITS)}"},{url:"icon.svg",revision:null}]);`;
const FILES = liveSiteFiles(SITE, WORKER_SOURCE, RUNTIME);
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
  const requests: string[] = [];
  const sleeps: number[] = [];
  const outcome = await awaitLiveSite({
    expectedBuild: BUILD,
    fetchFile: async (url): Promise<Fetched> => {
      requests.push(url);
      const round = Math.floor((requests.length - 1) / FILES.length) + 1;
      const { build, status } = answer(url, round);

      await Promise.resolve();

      return { build, status };
    },
    isLater: async (build) => {
      await Promise.resolve();

      return build === LATER_BUILD;
    },
    listFiles: async () => {
      await Promise.resolve();

      return FILES;
    },
    site: SITE,
    sleep: async (ms) => {
      await Promise.resolve();
      sleeps.push(ms);
    },
  });

  return { outcome, requests, sleeps };
}

const served: Answer = (url) =>
  url.endsWith("version.json") ? { build: BUILD, status: 200 } : { status: 200 };

describe("the files a live site must serve", () => {
  it("are the document, the version file, the service worker, every file it precaches and every file of the Python runtime", () => {
    expect(FILES).toEqual([
      "",
      "version.json",
      "sw.js",
      ENTRY_SCRIPT,
      "icon.svg",
      "pyodide/pyodide.asm.wasm",
      "pyodide/motes-0.1.0-pyemscripten_2025_0_wasm32.whl",
    ]);
  });

  it("are refused when the service worker lists none, so nothing passes for want of files", () => {
    expect(() => liveSiteFiles(SITE, "self.skipWaiting();", RUNTIME)).toThrow("lists no files");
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
    expect(requests).toHaveLength(CONSECUTIVE_ROUNDS * FILES.length);
    expect(sleeps).toEqual(Array.from({ length: CONSECUTIVE_ROUNDS - 1 }, () => INTERVAL_MS));
  });

  it("waits through a 503 and passes once the files answer 200 for the consecutive rounds", async () => {
    const { outcome, sleeps } = await poll((url, round) =>
      round <= SETTLING_ROUNDS && url === WHEEL_URL ? { status: 503 } : served(url, round),
    );
    expect(outcome.ok).toBe(true);
    expect(sleeps).toHaveLength(SETTLING_ROUNDS + CONSECUTIVE_ROUNDS - 1);
  });

  it("waits through a 503 for a script the page starts with, without which a first visit draws nothing", async () => {
    const { outcome, sleeps } = await poll((url, round) =>
      round <= SETTLING_ROUNDS && url === `${SITE}${ENTRY_SCRIPT}`
        ? { status: 503 }
        : served(url, round),
    );
    expect(outcome.ok).toBe(true);
    expect(sleeps).toHaveLength(SETTLING_ROUNDS + CONSECUTIVE_ROUNDS - 1);
  });

  it("starts the run of consecutive rounds again after a 503 in the middle of it", async () => {
    const { outcome, sleeps } = await poll((url, round) =>
      round === SETTLING_ROUNDS && url === SITE ? { status: 503 } : served(url, round),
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
    expect(requests).toHaveLength(MAX_ROUNDS * FILES.length);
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
        ? { build: round <= WRONG_BUILD_ROUNDS ? OTHER_BUILD : BUILD, status: 200 }
        : served(url, round),
    );
    expect(outcome.ok).toBe(true);
  });

  it("ends at once with a later build that replaced the expected one, whatever the files listed for the expected one answer", async () => {
    const { outcome, sleeps } = await poll((url) =>
      url.endsWith("version.json") ? { build: LATER_BUILD, status: 200 } : { status: 404 },
    );
    expect(outcome).toEqual({ build: LATER_BUILD, ok: true, rounds: 1 });
    expect(sleeps).toEqual([]);
  });

  it("ends with a later build that replaces the expected one in the middle of the consecutive rounds", async () => {
    const { outcome } = await poll((url, round) =>
      url.endsWith("version.json")
        ? { build: round < CONSECUTIVE_ROUNDS ? BUILD : LATER_BUILD, status: 200 }
        : served(url, round),
    );
    expect(outcome).toEqual({ build: LATER_BUILD, ok: true, rounds: CONSECUTIVE_ROUNDS });
  });

  it("waits while the version file names no build, then fails", async () => {
    const { outcome } = await poll(() => ({ status: 200 }));
    expect(outcome.ok).toBe(false);
  });

  it("counts an unreachable host as a failing round and reports it", async () => {
    const outcome = await awaitLiveSite({
      expectedBuild: BUILD,
      fetchFile: async () => {
        await Promise.resolve();
        throw new Error("connect ECONNREFUSED");
      },
      isLater: async () => {
        await Promise.resolve();

        return false;
      },
      listFiles: async () => {
        await Promise.resolve();

        return FILES;
      },
      site: SITE,
      sleep: async () => {
        await Promise.resolve();
      },
    });
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.reason).toContain("ECONNREFUSED");
    }
  });
});

describe("listing the files of the live site", () => {
  it("counts a round in which they cannot be listed as a failing one, and lists them again in the next", async () => {
    let listings = 0;
    const outcome = await awaitLiveSite({
      expectedBuild: BUILD,
      fetchFile: async (url) => {
        await Promise.resolve();
        const { build, status } = served(url, 1);

        return { build, status };
      },
      isLater: async () => {
        await Promise.resolve();

        return false;
      },
      listFiles: async () => {
        await Promise.resolve();
        listings += 1;
        if (listings === 1) {
          throw new Error("sw.js: answered 503");
        }

        return FILES;
      },
      site: SITE,
      sleep: async () => {
        await Promise.resolve();
      },
    });
    expect(outcome).toEqual({ build: BUILD, ok: true, rounds: 1 + CONSECUTIVE_ROUNDS });
    expect(listings).toBe(1 + CONSECUTIVE_ROUNDS);
  });
});

describe("checking the live site", () => {
  /**
   * Runs a commit's check against a site whose builds, deployment and check are scripted.
   * @param builds - The build the site settles on at each wait for it, in order.
   * @param deployments - What identifies the site's deployment at each reading of it, in order.
   * @param passes - Whether each run of the check passes, in order.
   * @returns The outcome and the number of runs made.
   */
  async function check(
    builds: readonly string[],
    deployments: readonly string[],
    passes: readonly boolean[],
  ): Promise<{ outcome: Verdict; runs: number }> {
    const settled = builds.values();
    const readings = deployments.values();
    const results = passes.values();
    let runs = 0;
    const outcome = await checkLiveSite({
      awaitSite: async () => {
        await Promise.resolve();
        const { done, value } = settled.next();
        if (done === true) {
          throw new Error("the site was waited for more often than expected");
        }

        return { build: value, ok: true, rounds: CONSECUTIVE_ROUNDS };
      },
      commit: BUILD,
      deployment: async () => {
        await Promise.resolve();
        const { done, value } = readings.next();
        if (done === true) {
          throw new Error("the deployment was read more often than expected");
        }

        return value;
      },
      run: async () => {
        await Promise.resolve();
        runs += 1;

        return results.next().value === true;
      },
    });

    return { outcome, runs };
  }

  it("passes on one run that passes", async () => {
    const { outcome, runs } = await check([BUILD], ["first"], [true]);
    expect(outcome).toEqual({ build: BUILD, checked: true, ok: true });
    expect(runs).toBe(1);
  });

  it("fails on one run that fails while the deployment stays the same", async () => {
    const { outcome, runs } = await check([BUILD], ["first", "first"], [false]);
    expect(outcome.ok).toBe(false);
    expect(runs).toBe(1);
  });

  it("leaves a later build that is already live to its own run, since the commit's expectations are not that build's", async () => {
    const { outcome, runs } = await check([LATER_BUILD], [], []);
    expect(outcome).toEqual({ build: LATER_BUILD, checked: false, ok: true });
    expect(runs).toBe(0);
  });

  it("leaves a later build that replaced the site under a failing run to its own run", async () => {
    const { outcome, runs } = await check([BUILD, LATER_BUILD], ["first", "second"], [false]);
    expect(outcome).toEqual({ build: LATER_BUILD, checked: false, ok: true });
    expect(runs).toBe(1);
  });

  it("checks the commit's build again when it was deployed anew under a failing run, and takes the result", async () => {
    const passing = await check([BUILD, BUILD], ["first", "second", "second"], [false, true]);
    expect(passing.outcome).toEqual({ build: BUILD, checked: true, ok: true });
    expect(passing.runs).toBe(2);
    const failing = await check(
      [BUILD, BUILD],
      ["first", "second", "second", "second"],
      [false, false],
    );
    expect(failing.outcome.ok).toBe(false);
    expect(failing.runs).toBe(2);
  });

  it("runs nothing against a site that never settles", async () => {
    let runs = 0;
    const outcome = await checkLiveSite({
      awaitSite: async () => {
        await Promise.resolve();

        return { ok: false, reason: "unsettled" };
      },
      commit: BUILD,
      deployment: async () => {
        await Promise.resolve();

        return "first";
      },
      run: async () => {
        await Promise.resolve();
        runs += 1;

        return true;
      },
    });
    expect(outcome).toEqual({ ok: false, reason: "unsettled" });
    expect(runs).toBe(0);
  });
});
