import { describe, expect, it } from "vitest";
import { INSTALL_ATTEMPTS, installWithRetries, retryPause } from "../src/offline/install-retry.ts";
import type { InstallRetry } from "../src/offline/install-retry.ts";
import type { OfflineState, PreparationOutcome } from "../src/offline/offline-cache.ts";

const FIRST_FAILURE = 1;
const SECOND_FAILURE = 2;
const THIRD_FAILURE = 3;
const DOUBLE = 2;
const FINISHED: PreparationOutcome = { kind: "finished" };
const REFUSED: PreparationOutcome = { kind: "not-installed", message: "a file answered 503" };
const NOT_CACHED: PreparationOutcome = { kind: "not-cached", message: "the wheel answered 503" };

/** What registering again does when a test says nothing else. */
const ACCEPTED = async (): Promise<void> => Promise.resolve();

/**
 * Runs the retry with attempts that end as given, in order, and records what it did.
 * @param outcomes - How each attempt ends.
 * @param reinstall - What registering again does.
 * @param reinstallFirst - Whether the first attempt starts by registering again.
 * @returns What it did, in order, and whether the service worker installed.
 */
async function run(
  outcomes: readonly PreparationOutcome[],
  reinstall: () => Promise<void>,
  reinstallFirst: boolean,
): Promise<{ readonly events: (OfflineState | string)[]; readonly installed: boolean }> {
  const events: (OfflineState | string)[] = [];
  let next = 0;
  const retry: InstallRetry = {
    attempt: async () => {
      events.push("attempt");
      const outcome = outcomes[next];
      next += 1;
      if (outcome === undefined) {
        throw new Error("more attempts than the test allows");
      }

      return Promise.resolve(outcome);
    },
    pause: async (milliseconds) => {
      events.push(`pause ${String(milliseconds)}`);

      return Promise.resolve();
    },
    reinstall: async () => {
      events.push("reinstall");

      return reinstall();
    },
    report: (state) => {
      events.push(state);
    },
  };
  const installed = await installWithRetries(retry, reinstallFirst);

  return { events, installed };
}

describe("retrying the service worker's install", () => {
  it("makes one attempt and reports nothing when the install works", async () => {
    expect(await run([FINISHED], ACCEPTED, false)).toEqual({
      events: ["attempt"],
      installed: true,
    });
  });

  it("reports the failure, pauses, registers again and succeeds on the next attempt", async () => {
    const { events, installed } = await run([REFUSED, FINISHED], ACCEPTED, false);
    expect(installed).toBe(true);
    expect(events).toEqual([
      "attempt",
      { attempt: 1, attempts: INSTALL_ATTEMPTS, kind: "retrying", message: REFUSED.message },
      `pause ${String(retryPause(1))}`,
      "reinstall",
      "attempt",
    ]);
  });

  it("doubles the pause after each failure", () => {
    expect(retryPause(SECOND_FAILURE)).toBe(retryPause(FIRST_FAILURE) * DOUBLE);
    expect(retryPause(THIRD_FAILURE)).toBe(retryPause(SECOND_FAILURE) * DOUBLE);
  });

  it("stops with a failure the user can retry once every attempt has failed", async () => {
    const { events, installed } = await run(
      Array.from({ length: INSTALL_ATTEMPTS }, () => REFUSED),
      ACCEPTED,
      false,
    );
    expect(installed).toBe(false);
    expect(events.filter((event) => event === "attempt")).toHaveLength(INSTALL_ATTEMPTS);
    expect(
      events.filter((event) => typeof event === "string" && event.startsWith("pause")),
    ).toHaveLength(INSTALL_ATTEMPTS - 1);
    expect(events.at(-1)).toEqual({ kind: "failed", message: REFUSED.message });
  });

  it("counts a refused registration as a failed attempt and tries again", async () => {
    let refusals = 1;
    const { events, installed } = await run(
      [FINISHED],
      async () => {
        if (refusals > 0) {
          refusals -= 1;
          throw new Error("the script could not be fetched");
        }

        return Promise.resolve();
      },
      true,
    );
    expect(installed).toBe(true);
    expect(events).toEqual([
      "reinstall",
      {
        attempt: 1,
        attempts: INSTALL_ATTEMPTS,
        kind: "retrying",
        message: "the script could not be fetched",
      },
      `pause ${String(retryPause(1))}`,
      "reinstall",
      "attempt",
    ]);
  });

  it("tries again after a file could not be cached, keeping the installed service worker", async () => {
    const { events, installed } = await run([NOT_CACHED, FINISHED], ACCEPTED, false);
    expect(installed).toBe(true);
    expect(events).toEqual([
      "attempt",
      { attempt: 1, attempts: INSTALL_ATTEMPTS, kind: "retrying", message: NOT_CACHED.message },
      `pause ${String(retryPause(1))}`,
      "attempt",
    ]);
  });

  it("stops with the last failure and says the service worker installed when only caching failed", async () => {
    const { events, installed } = await run(
      Array.from({ length: INSTALL_ATTEMPTS }, () => NOT_CACHED),
      ACCEPTED,
      false,
    );
    expect(installed).toBe(true);
    expect(events).not.toContain("reinstall");
    expect(events.at(-1)).toEqual({ kind: "failed", message: NOT_CACHED.message });
  });
});
