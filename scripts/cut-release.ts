import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";

/**
 * Cuts the release with semantic-release and hands the tag it cut to the publish jobs, treating a run that failed after it had created both the tag and a published GitHub release as a release.
 *
 * semantic-release pushes the tag and then creates the GitHub release. Its GitHub plugin retries a request that failed in transit, so a create that did succeed can be sent again and answered with 422 `already_exists`, which ends the run with a non-zero exit although everything it exists to do is done. The tag at HEAD and the published release are the whole outcome, so after a non-zero exit this script succeeds only when exactly one new `v*` tag points at HEAD and that tag's GitHub release exists and is not a draft. Every other failure exits with semantic-release's own code: no new tag, several new tags, a draft or a missing release.
 *
 * Usage: `node scripts/cut-release.ts`, with `GITHUB_TOKEN` and `GH_TOKEN` set, writing `tag=<tag>` (empty when nothing was cut) to `GITHUB_OUTPUT`.
 */

/** What a tag's GitHub release is: published, a draft, or not found. */
export type ReleaseState = "published" | "draft" | "absent";

/** What the cut reads from and does to the world, so it can be tested without git, semantic-release or GitHub. */
export interface Environment {
  /** The `v*` tags that point at HEAD now, sorted. */
  readonly tagsAtHead: () => readonly string[];
  /** Runs semantic-release to the end and returns its exit code. */
  readonly semanticRelease: () => number;
  /** Reads the GitHub release of a tag. */
  readonly releaseState: (tag: string) => ReleaseState;
}

/** The outcome of a cut. */
export interface Outcome {
  readonly ok: boolean;
  /** The tag cut, empty when none was. */
  readonly tag: string;
  /** What the step exits with: zero when `ok`, otherwise semantic-release's own code or `FAILURE_EXIT_CODE`. */
  readonly exitCode: number;
  readonly message: string;
}

/** The exit code for a failure semantic-release did not report itself, such as more than one new tag after a successful run, and for a run it never got to finish (killed by a signal). */
export const FAILURE_EXIT_CODE = 1;

/**
 * The tags present after that were not present before.
 * @param before - The tags before semantic-release.
 * @param after - The tags after it.
 * @returns The new tags, in their order after.
 */
export function newTags(before: readonly string[], after: readonly string[]): readonly string[] {
  const known = new Set(before);

  return after.filter((tag) => !known.has(tag));
}

/**
 * Runs semantic-release and decides what its outcome means for the job.
 * @param env - Where the tags, the run and the GitHub release come from.
 * @returns The outcome: a success carrying the tag cut (empty when there was none) or the failure to report.
 */
export function cut(env: Environment): Outcome {
  const before = env.tagsAtHead();
  const exitCode = env.semanticRelease();
  const created = newTags(before, env.tagsAtHead());
  const [only] = created;
  if (created.length > 1) {
    return {
      ok: false,
      tag: "",
      exitCode: exitCode === 0 ? FAILURE_EXIT_CODE : exitCode,
      message: `semantic-release created more than one tag: ${created.join(" ")}`,
    };
  }
  if (exitCode === 0) {
    return {
      ok: true,
      tag: only ?? "",
      exitCode,
      message: only === undefined ? "no release cut" : `cut ${only}`,
    };
  }
  if (only === undefined) {
    return {
      ok: false,
      tag: "",
      exitCode,
      message: `semantic-release exited ${String(exitCode)} and cut no tag`,
    };
  }
  const state = env.releaseState(only);
  if (state === "published") {
    return {
      ok: true,
      tag: only,
      exitCode: 0,
      message: `semantic-release exited ${String(exitCode)} after creating ${only} and its published GitHub release, so the release stands`,
    };
  }

  return {
    ok: false,
    tag: "",
    exitCode,
    message: `semantic-release exited ${String(exitCode)} after creating ${only}, whose GitHub release is ${state === "draft" ? "a draft" : "missing"}`,
  };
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
 * Reads the live tags at HEAD.
 * @returns The `v*` tags pointing at HEAD, sorted.
 */
function liveTagsAtHead(): readonly string[] {
  return output("git", ["tag", "--points-at", "HEAD", "--list", "v*"])
    .split("\n")
    .filter((tag) => tag !== "")
    .sort();
}

/**
 * Reads a tag's GitHub release. A failed lookup is `absent`, so a release that cannot be shown to exist is never taken to.
 * @param repository - The `owner/name` GitHub repository.
 * @param tag - The release tag.
 * @returns The release's state.
 */
function liveReleaseState(repository: string, tag: string): ReleaseState {
  try {
    const draft = output("gh", [
      "release",
      "view",
      tag,
      "--repo",
      repository,
      "--json",
      "isDraft",
      "--jq",
      ".isDraft",
    ]);

    return draft === "true" ? "draft" : "published";
  } catch {
    return "absent";
  }
}

if (import.meta.main) {
  const repository = process.env.GITHUB_REPOSITORY ?? "";
  const outcome = cut({
    tagsAtHead: liveTagsAtHead,
    semanticRelease: () =>
      spawnSync("pnpm", ["exec", "semantic-release"], { stdio: "inherit" }).status ??
      FAILURE_EXIT_CODE,
    releaseState: (tag) => liveReleaseState(repository, tag),
  });
  console.log(outcome.message);
  const outputFile = process.env.GITHUB_OUTPUT;
  if (outcome.ok && outputFile !== undefined && outputFile !== "") {
    appendFileSync(outputFile, `tag=${outcome.tag}\n`);
  }
  process.exitCode = outcome.exitCode;
}
