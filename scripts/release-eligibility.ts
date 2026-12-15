import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { commitTypes } from "../release.config.ts";

/**
 * Decides whether a run on `main` may cut a release, so the release rate stays inside the registries' limits by construction instead of by when GitHub delivers a cron.
 *
 * A release is eligible when there is a releasable conventional commit since the last release tag (the same types `release.config.ts` releases) and at least `MIN_RELEASE_INTERVAL_MS` has passed since that release was published.
 *
 * Usage: `node scripts/release-eligibility.ts <mode>`, writing `eligible=true|false` and `reason=...` to `GITHUB_OUTPUT`. `check` decides once. `wait` (a push) sleeps until the interval has passed when only the interval stands in the way, in slices of `WAIT_SLICE_MS` with `main` read again after each, and gives up when a newer commit has reached `main`, since that commit's own run takes over. `manual` (a manual run with no tag) is always eligible: a person chose to release, and semantic-release cuts nothing when there is nothing to release.
 */

const MS_PER_MINUTE = 60_000;

const MINUTES_PER_HOUR = 60;

const MS_PER_HOUR = MS_PER_MINUTE * MINUTES_PER_HOUR;

/** A single 32-bit cell, which `Atomics.wait` needs to sleep on. */
const SLEEP_CELL_BYTES = 4;

const HOURS_PER_DAY = 24;

/** crates.io refuses a crate's new versions past a rolling daily cap, observed as twenty for `motes` (docs/publishing.md). The cap is operator configuration and not published, so this is the observed value. */
export const CRATES_IO_DAILY_VERSION_CAP = 20;

/** The share of the daily cap automatic releases may use. The rest is left for manual runs and for re-runs of a failed publish, which publish no new version but are not free to lose. */
export const AUTOMATIC_SHARE_OF_CAP = 0.5;

/** The least time between two releases, in whole hours: a day divided by the releases a day the automatic share allows, rounded up. Releases at least this far apart number at most `floor(24 / interval) + 1` in any rolling day, which is within the share. */
export const MIN_RELEASE_INTERVAL_HOURS = Math.ceil(
  HOURS_PER_DAY / (CRATES_IO_DAILY_VERSION_CAP * AUTOMATIC_SHARE_OF_CAP),
);

export const MIN_RELEASE_INTERVAL_MS = MIN_RELEASE_INTERVAL_HOURS * MS_PER_HOUR;

const WAIT_SLICE_MINUTES = 5;

/** The longest a waiting run sleeps before it reads `main` again. A run superseded by a newer push ends within one slice of that push, not after the whole interval, so superseded runs do not sit idle for hours. Each read costs a few GitHub API calls, so a slice is minutes, not seconds: a full interval is `MIN_RELEASE_INTERVAL_HOURS * 60 / WAIT_SLICE_MINUTES` reads. The last sleep is shortened to the exact remainder, so the newest run still releases as soon as the interval ends. */
export const WAIT_SLICE_MS = WAIT_SLICE_MINUTES * MS_PER_MINUTE;

/** One commit as `git log` reports it. */
export interface Commit {
  readonly subject: string;
  readonly body: string;
}

const CONVENTIONAL_SUBJECT = /^(?<type>[a-z]+)(?:\([^)]*\))?(?<breaking>!)?: /u;
const BREAKING_FOOTER = /^BREAKING[ -]CHANGE: /mu;

/**
 * Whether a commit would release a version, by the rules of `release.config.ts`: a breaking change of any type, or a type that releases.
 * @param commit - The commit.
 * @returns True when semantic-release would cut a version for it.
 */
export function releases(commit: Commit): boolean {
  const match = CONVENTIONAL_SUBJECT.exec(commit.subject);
  if (match?.groups === undefined) {
    return false;
  }
  if (match.groups.breaking !== undefined || BREAKING_FOOTER.test(commit.body)) {
    return true;
  }

  return commitTypes.some((t) => t.type === match.groups?.type && t.release !== false);
}

/**
 * Rounds a duration up to whole minutes, for messages.
 * @param ms - The duration in milliseconds.
 * @returns Whole minutes.
 */
function minutes(ms: number): number {
  return Math.ceil(ms / MS_PER_MINUTE);
}

/** What the interval and the commits together decide. */
export interface Decision {
  /** Whether a release may be cut now. */
  readonly eligible: boolean;
  /** Milliseconds until the interval has passed, zero once it has. */
  readonly remainingMs: number;
  readonly reason: string;
}

/**
 * Decides eligibility from the commits since the last release and when it was published.
 * @param commits - The commits since the last release tag, none when there is no tag.
 * @param lastReleaseAt - When the last release was published, or undefined when there is none.
 * @param now - The current time.
 * @returns Whether to release now, and how long the interval still has to run.
 */
export function decide(
  commits: readonly Commit[],
  lastReleaseAt: Date | undefined,
  now: Date,
): Decision {
  const remainingMs =
    lastReleaseAt === undefined
      ? 0
      : Math.max(0, lastReleaseAt.getTime() + MIN_RELEASE_INTERVAL_MS - now.getTime());
  if (!commits.some(releases)) {
    return { eligible: false, remainingMs, reason: "no releasable commit since the last release" };
  }
  if (remainingMs > 0) {
    return {
      eligible: false,
      remainingMs,
      reason: `${String(minutes(remainingMs))} minutes of the ${String(MIN_RELEASE_INTERVAL_HOURS)} hour interval remain`,
    };
  }

  return { eligible: true, remainingMs, reason: "a releasable commit and the interval has passed" };
}

/** The repository's state a decision reads. */
export interface Snapshot {
  readonly commits: readonly Commit[];
  readonly lastReleaseAt: Date | undefined;
  /** The commit `main` is at now. */
  readonly tip: string;
}

/** What the decision loop reads from and does to the world, so it can be tested without GitHub. */
export interface Environment {
  readonly snapshot: () => Snapshot;
  readonly now: () => Date;
  readonly sleep: (ms: number) => void;
}

/**
 * Runs one mode to a final decision.
 * @param mode - `check`, `wait` or `manual`, as in the file's description.
 * @param sha - The commit this run is for.
 * @param env - Where the state comes from.
 * @returns The final decision.
 */
export function run(mode: "check" | "wait" | "manual", sha: string, env: Environment): Decision {
  if (mode === "manual") {
    return { eligible: true, remainingMs: 0, reason: "a manual run releases whatever there is" };
  }
  for (;;) {
    const state = env.snapshot();
    const decision = decide(state.commits, state.lastReleaseAt, env.now());
    if (mode === "check" || !state.commits.some(releases)) {
      return decision;
    }
    if (state.tip !== sha) {
      return {
        eligible: false,
        remainingMs: decision.remainingMs,
        reason: "a newer commit on main will release instead",
      };
    }
    if (decision.eligible) {
      return decision;
    }
    env.sleep(Math.min(decision.remainingMs, WAIT_SLICE_MS));
  }
}

/**
 * Runs a command and returns its trimmed output.
 * @param command - The program.
 * @param args - Its arguments.
 * @returns Standard output without surrounding whitespace.
 */
function output(command: string, args: readonly string[]): string {
  return execFileSync(command, args, { encoding: "utf8" }).trim();
}

/**
 * Reads the live state from git and GitHub: the last release tag reachable from HEAD, when its release was published and the commits since it.
 * @param repository - The `owner/name` GitHub repository.
 * @returns The state now.
 */
function liveSnapshot(repository: string): Snapshot {
  const tip = output("gh", ["api", `repos/${repository}/commits/main`, "--jq", ".sha"]);
  let tag: string | undefined;
  try {
    tag = output("git", ["describe", "--tags", "--abbrev=0", "--match", "v*"]);
  } catch {
    tag = undefined;
  }
  const range = tag === undefined ? "HEAD" : `${tag}..HEAD`;
  const log = output("git", ["log", range, "--format=%s%x00%b%x1e"]);
  const commits = log
    .split("\x1e")
    .map((entry) => entry.replace(/^\n/u, ""))
    .filter((entry) => entry !== "")
    .map((entry) => {
      const [subject = "", body = ""] = entry.split("\x00");

      return { subject, body };
    });
  const published =
    tag === undefined
      ? undefined
      : output("gh", [
          "release",
          "view",
          tag,
          "--repo",
          repository,
          "--json",
          "publishedAt",
          "--jq",
          ".publishedAt",
        ]);

  return { commits, lastReleaseAt: published === undefined ? undefined : new Date(published), tip };
}

if (import.meta.main) {
  const mode = process.argv[2];
  if (mode !== "check" && mode !== "wait" && mode !== "manual") {
    throw new Error(`expected a mode of check, wait or manual, received "${String(mode)}"`);
  }
  const sha = process.env.GITHUB_SHA ?? "";
  const repository = process.env.GITHUB_REPOSITORY ?? "";
  const decision = run(mode, sha, {
    snapshot: () => liveSnapshot(repository),
    now: () => new Date(),
    sleep: (ms) => {
      console.log(`waiting ${String(minutes(ms))} minutes before reading main again`);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(SLEEP_CELL_BYTES)), 0, 0, ms);
    },
  });
  const eligible = String(decision.eligible);
  console.log(`eligible=${eligible}: ${decision.reason}`);
  const outputFile = process.env.GITHUB_OUTPUT;
  if (outputFile !== undefined && outputFile !== "") {
    appendFileSync(outputFile, `eligible=${eligible}\nreason=${decision.reason}\n`);
  }
}
