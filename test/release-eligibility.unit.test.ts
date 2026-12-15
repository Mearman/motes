import { describe, expect, it } from "vitest";
import { commitTypes } from "../release.config.ts";
import {
  AUTOMATIC_SHARE_OF_CAP,
  CRATES_IO_DAILY_VERSION_CAP,
  MIN_RELEASE_INTERVAL_HOURS,
  MIN_RELEASE_INTERVAL_MS,
  WAIT_SLICE_MS,
  decide,
  releases,
  run,
  type Commit,
  type Snapshot,
} from "../scripts/release-eligibility.ts";

const HOUR_MS = 3_600_000;
const HOURS_PER_DAY = 24;

const MANY_INTERVALS = 10;

const NOW = new Date("2026-01-10T12:00:00Z");

/**
 * A time the given number of milliseconds before `NOW`.
 * @param ms - How long before.
 * @returns The time.
 */
function ago(ms: number): Date {
  return new Date(NOW.getTime() - ms);
}

const FIX: Commit = { subject: "fix: handle an empty document", body: "" };
const CHORE: Commit = { subject: "chore: tidy", body: "" };

describe("the release interval", () => {
  it("lets automatic releases use no more than their share of the registry cap in any rolling day", () => {
    const mostInADay = Math.floor(HOURS_PER_DAY / MIN_RELEASE_INTERVAL_HOURS) + 1;
    expect(mostInADay).toBeLessThanOrEqual(CRATES_IO_DAILY_VERSION_CAP * AUTOMATIC_SHARE_OF_CAP);
  });

  it("is the shortest whole number of hours that does", () => {
    const shorter = MIN_RELEASE_INTERVAL_HOURS - 1;
    const mostInADay = Math.floor(HOURS_PER_DAY / shorter) + 1;
    expect(mostInADay).toBeGreaterThan(CRATES_IO_DAILY_VERSION_CAP * AUTOMATIC_SHARE_OF_CAP);
  });

  it("is expressed in milliseconds from the hours", () => {
    expect(MIN_RELEASE_INTERVAL_MS).toBe(MIN_RELEASE_INTERVAL_HOURS * HOUR_MS);
  });
});

describe("which commits release", () => {
  it("releases exactly the types release.config.ts releases", () => {
    for (const { type, release } of commitTypes) {
      expect(releases({ subject: `${type}: something`, body: "" })).toBe(release !== false);
    }
  });

  it("reads a scope", () => {
    expect(releases({ subject: "feat(app): add a view", body: "" })).toBe(true);
    expect(releases({ subject: "test(app): add a check", body: "" })).toBe(false);
  });

  it("releases a breaking change of a type that otherwise does not", () => {
    expect(releases({ subject: "chore!: drop a format", body: "" })).toBe(true);
    expect(releases({ subject: "docs: describe", body: "BREAKING CHANGE: the format moved" })).toBe(
      true,
    );
  });

  it("does not release a subject that is not conventional", () => {
    expect(releases({ subject: "Merge branch 'main'", body: "" })).toBe(false);
    expect(releases({ subject: "fixed things", body: "" })).toBe(false);
    expect(releases({ subject: "unknown: something", body: "" })).toBe(false);
  });
});

describe("the decision", () => {
  it("releases a releasable commit once the interval has passed", () => {
    const decision = decide([CHORE, FIX], ago(MIN_RELEASE_INTERVAL_MS), NOW);
    expect(decision.eligible).toBe(true);
    expect(decision.remainingMs).toBe(0);
  });

  it("waits out the rest of the interval, to the millisecond", () => {
    const decision = decide([FIX], ago(MIN_RELEASE_INTERVAL_MS - 1), NOW);
    expect(decision.eligible).toBe(false);
    expect(decision.remainingMs).toBe(1);
    expect(decide([FIX], ago(0), NOW).remainingMs).toBe(MIN_RELEASE_INTERVAL_MS);
  });

  it("releases nothing when no commit releases, however long ago the last release was", () => {
    expect(decide([CHORE], ago(MANY_INTERVALS * MIN_RELEASE_INTERVAL_MS), NOW).eligible).toBe(
      false,
    );
    expect(decide([], undefined, NOW).eligible).toBe(false);
  });

  it("has no interval to wait for before the first release", () => {
    expect(decide([FIX], undefined, NOW).eligible).toBe(true);
  });
});

/**
 * A fake world that records its sleeps and moves its clock by them.
 * @param states - The snapshot to read at each successive read; the last repeats.
 * @param start - The clock's start.
 * @returns The environment and the sleeps it saw.
 */
function world(states: readonly Snapshot[], start: Date) {
  let clock = start.getTime();
  let reads = 0;
  const sleeps: number[] = [];

  return {
    sleeps,
    env: {
      snapshot: (): Snapshot => {
        const state = states[Math.min(reads, states.length - 1)];
        reads += 1;
        if (state === undefined) {
          throw new Error("no state");
        }

        return state;
      },
      now: () => new Date(clock),
      sleep: (ms: number) => {
        sleeps.push(ms);
        clock += ms;
      },
    },
  };
}

/**
 * The sum of the sleeps.
 * @param sleeps - The durations slept, in milliseconds.
 * @returns Their total.
 */
function total(sleeps: readonly number[]): number {
  return sleeps.reduce((sum, ms) => sum + ms, 0);
}

describe("running a mode", () => {
  const HOUR_AGO = ago(HOUR_MS);

  it("check decides once and never sleeps", () => {
    const { env, sleeps } = world([{ commits: [FIX], lastReleaseAt: HOUR_AGO, tip: "a" }], NOW);
    expect(run("check", "a", env).eligible).toBe(false);
    expect(sleeps).toEqual([]);
  });

  it("manual is eligible without reading anything", () => {
    const { env } = world([], NOW);
    expect(run("manual", "a", env).eligible).toBe(true);
  });

  it("wait sleeps the whole remaining interval in total and then releases the tip", () => {
    const { env, sleeps } = world([{ commits: [FIX], lastReleaseAt: HOUR_AGO, tip: "a" }], NOW);
    expect(run("wait", "a", env).eligible).toBe(true);
    expect(total(sleeps)).toBe(MIN_RELEASE_INTERVAL_MS - HOUR_MS);
  });

  it("wait never sleeps for more than one slice at a time", () => {
    const { env, sleeps } = world([{ commits: [FIX], lastReleaseAt: HOUR_AGO, tip: "a" }], NOW);
    run("wait", "a", env);
    expect(sleeps.length).toBeGreaterThan(1);
    expect(Math.max(...sleeps)).toBeLessThanOrEqual(WAIT_SLICE_MS);
  });

  it("wait gives way within one slice of a newer commit appearing, not after the whole interval", () => {
    const { env, sleeps } = world(
      [
        { commits: [FIX], lastReleaseAt: HOUR_AGO, tip: "a" },
        { commits: [FIX], lastReleaseAt: HOUR_AGO, tip: "b" },
      ],
      NOW,
    );
    const decision = run("wait", "a", env);
    expect(decision.eligible).toBe(false);
    expect(decision.reason).toBe("a newer commit on main will release instead");
    expect(total(sleeps)).toBeLessThanOrEqual(WAIT_SLICE_MS);
  });

  it("wait gives way when a newer commit has reached main, without sleeping", () => {
    const { env, sleeps } = world([{ commits: [FIX], lastReleaseAt: HOUR_AGO, tip: "b" }], NOW);
    const decision = run("wait", "a", env);
    expect(decision.eligible).toBe(false);
    expect(sleeps).toEqual([]);
  });

  it("wait gives way to a newer commit even when this one could release at once", () => {
    const { env, sleeps } = world(
      [{ commits: [FIX], lastReleaseAt: ago(MIN_RELEASE_INTERVAL_MS), tip: "b" }],
      NOW,
    );
    expect(run("wait", "a", env).eligible).toBe(false);
    expect(sleeps).toEqual([]);
  });

  it("wait gives way if a newer commit arrives during the sleep", () => {
    const { env, sleeps } = world(
      [
        { commits: [FIX], lastReleaseAt: HOUR_AGO, tip: "a" },
        { commits: [FIX], lastReleaseAt: HOUR_AGO, tip: "b" },
      ],
      NOW,
    );
    expect(run("wait", "a", env).eligible).toBe(false);
    expect(sleeps).toHaveLength(1);
    expect(total(sleeps)).toBeLessThanOrEqual(WAIT_SLICE_MS);
  });

  it("wait does not release if another release was cut during the sleep, and waits again for the new interval", () => {
    const { env, sleeps } = world(
      [
        { commits: [FIX], lastReleaseAt: HOUR_AGO, tip: "a" },
        { commits: [FIX], lastReleaseAt: new Date(NOW.getTime() + 2 * HOUR_MS), tip: "a" },
        { commits: [FIX], lastReleaseAt: new Date(NOW.getTime() + 2 * HOUR_MS), tip: "a" },
      ],
      NOW,
    );
    expect(run("wait", "a", env).eligible).toBe(true);
    expect(total(sleeps)).toBe(2 * HOUR_MS + MIN_RELEASE_INTERVAL_MS);
  });

  it("wait does not sleep when nothing would release", () => {
    const { env, sleeps } = world([{ commits: [CHORE], lastReleaseAt: HOUR_AGO, tip: "a" }], NOW);
    expect(run("wait", "a", env).eligible).toBe(false);
    expect(sleeps).toEqual([]);
  });
});
