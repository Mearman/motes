import { PYODIDE_DIRECTORY, SERVICE_WORKER_FILE, VERSION_FILE } from "../app/src/offline/paths.ts";
import { precacheEntries } from "../app/src/offline/precache-manifest.ts";

const MS_PER_SECOND = 1000;

/** The status of a file that is served. */
const HTTP_OK = 200;

const INTERVAL_SECONDS = 5;

/** The pause between two rounds of requests. */
export const INTERVAL_MS = INTERVAL_SECONDS * MS_PER_SECOND;

const SETTLE_ALLOWANCE_SECONDS = 120;

/** How long a deployment the host has already announced may keep answering a request with a 503 before it is called broken. Pages serves a deployment some time after it is made, and the 503s observed after one lasted well inside this. */
export const SETTLE_ALLOWANCE_MS = SETTLE_ALLOWANCE_SECONDS * MS_PER_SECOND;

/** The rounds in a row in which every file must answer correctly: more than one, so a host that answers 200 once between two 503s is not taken for settled. */
export const CONSECUTIVE_ROUNDS = 3;

/** The most rounds made: the settling allowance spent in full, then the run of correct rounds that ends the wait. A site that has not settled by then fails the job, and so bounds the wait at `MAX_ROUNDS * INTERVAL_MS` plus the requests themselves. */
export const MAX_ROUNDS = Math.ceil(SETTLE_ALLOWANCE_MS / INTERVAL_MS) + CONSECUTIVE_ROUNDS;

const REQUEST_TIMEOUT_SECONDS = 15;

/** The longest one request may take before it counts as failed. */
export const REQUEST_TIMEOUT_MS = REQUEST_TIMEOUT_SECONDS * MS_PER_SECOND;

/** What one request to the site came back with: its status and, for the version file, the build it names. */
export interface Fetched {
  readonly status: number;
  readonly build?: string | undefined;
}

/** The result of the wait: ready, or why it was not by the last round made. */
export type Outcome =
  | { readonly ok: true; readonly build: string; readonly rounds: number }
  | { readonly ok: false; readonly reason: string };

export interface AwaitOptions {
  /** The address of the site, ending in `/`. */
  readonly site: string;
  /** The build the version file must name, unless it names a later one. */
  readonly expectedBuild: string;
  /** Whether a build other than the expected one was made from a descendant of its commit, so a newer push's deployment replaced it. Rejects when that cannot be told. */
  readonly isLater: (build: string) => Promise<boolean>;
  /** Lists the files to request, below the site's address; the empty path is the document. Asked in every round, since a deployment that replaces the build replaces the names of its files. Rejects when the site does not say. */
  readonly listFiles: () => Promise<readonly string[]>;
  /** Requests a file. The version file's answer carries its build. Rejects when the host cannot be reached. */
  readonly fetchFile: (url: string) => Promise<Fetched>;
  readonly sleep: (ms: number) => Promise<void>;
  readonly consecutiveRounds?: number;
  readonly maxRounds?: number;
  readonly intervalMs?: number;
}

/**
 * The files the deployed app needs a first visit to be able to cache everything and then run offline, below the site's address: the document, the file that names the build, the service worker's script, every file that script precaches (the page's own scripts and styles among them, without which the page draws nothing) and every file of the Python runtime (Pyodide's and the motes wheel), all from the lists the build and the app use.
 * @param site - The address of the site, ending in `/`.
 * @param workerSource - The source of the service worker the site serves.
 * @param runtimeFiles - The files of the Python runtime as `pythonRuntime()` of the build lists them.
 * @returns The paths, the document first.
 * @throws When the service worker lists no files, so a wait never passes for want of anything to request.
 */
export function liveSiteFiles(
  site: string,
  workerSource: string,
  runtimeFiles: readonly { readonly name: string }[],
): readonly string[] {
  const precached = precacheEntries(workerSource, `${site}${SERVICE_WORKER_FILE}`);
  if (precached.length === 0) {
    throw new Error(`${site}${SERVICE_WORKER_FILE}: lists no files to precache`);
  }

  return [
    "",
    VERSION_FILE,
    SERVICE_WORKER_FILE,
    ...precached.map(({ url }) => url.slice(site.length)),
    ...runtimeFiles.map(({ name }) => `${PYODIDE_DIRECTORY}${name}`),
  ];
}

/** What one request showed: why the file does not yet count as served, or the build it names when it is the version file and is served. */
interface Checked {
  readonly build?: string | undefined;
  readonly fault?: string | undefined;
}

/** A run of correct rounds in a row that all named one build. */
interface Streak {
  readonly build: string | undefined;
  readonly rounds: number;
}

const NO_STREAK: Streak = { build: undefined, rounds: 0 };

/**
 * Lists and requests every file of the site in rounds until all of them answer 200, with the version file naming the expected build, for the required number of rounds in a row. A later build ends the wait as soon as it is named, whatever its files answer: a deployment never goes back to an earlier build, and the files listed are of the expected one. A host still answering 503 after a deployment, or still serving an earlier build, is waited out; a site that does not settle within the bounded rounds fails with the last fault seen. The strict fault check of the browser spec stays as it is: this only keeps it from starting while a deployment is settling.
 * @param options - The site, the expected build, how its files are listed and the means of requesting and waiting.
 * @returns Ready after the rounds in a row with the expected build, or at once with a later one, or the last fault when the bound is exceeded.
 */
export async function awaitLiveSite(options: AwaitOptions): Promise<Outcome> {
  const required = options.consecutiveRounds ?? CONSECUTIVE_ROUNDS;
  const maxRounds = options.maxRounds ?? MAX_ROUNDS;
  const intervalMs = options.intervalMs ?? INTERVAL_MS;

  /** Requests one file; a host that cannot be reached is a fault. */
  const check = async (file: string): Promise<Checked> => {
    const url = `${options.site}${file}`;
    try {
      const { build, status } = await options.fetchFile(url);
      if (status !== HTTP_OK) {
        return { fault: `${url}: answered ${String(status)}` };
      }
      if (file !== VERSION_FILE) {
        return {};
      }
      const accepted =
        build !== undefined && (build === options.expectedBuild || (await options.isLater(build)));

      return accepted
        ? { build }
        : {
            fault: `${url}: names build ${String(build)}, not the expected ${options.expectedBuild} or a later one`,
          };
    } catch (error) {
      return {
        fault: `${url}: could not be checked (${error instanceof Error ? error.message : String(error)})`,
      };
    }
  };

  const round = async (number: number, streak: Streak, last: string): Promise<Outcome> => {
    const listed = await options.listFiles().then(
      (files) => ({ files }),
      (error: unknown) => ({
        fault: `the files of the site could not be listed (${error instanceof Error ? error.message : String(error)})`,
      }),
    );
    const checked: readonly Checked[] =
      "files" in listed ? await Promise.all(listed.files.map(check)) : [listed];
    const found = checked.flatMap(({ fault }) => (fault === undefined ? [] : [fault]));
    const build = checked.find((file) => file.build !== undefined)?.build;
    if (build !== undefined && build !== options.expectedBuild) {
      return { build, ok: true, rounds: number };
    }
    const steady =
      found.length === 0
        ? { build, rounds: build === streak.build ? streak.rounds + 1 : 1 }
        : NO_STREAK;
    if (steady.build !== undefined && steady.rounds >= required) {
      return { build: steady.build, ok: true, rounds: number };
    }
    const latest = found.length === 0 ? last : found.join("; ");
    if (number >= maxRounds) {
      return {
        ok: false,
        reason: `the site did not answer correctly for ${String(required)} rounds in a row within ${String(maxRounds)} rounds: ${latest}`,
      };
    }
    await options.sleep(intervalMs);

    return round(number + 1, steady, latest);
  };

  return round(1, NO_STREAK, "no request was made");
}

/** The result of a check: the build that is live, and whether it is the commit's own and was checked, or a later one, which its own run checks; or why the commit's build failed. */
export type Verdict =
  | { readonly ok: true; readonly build: string; readonly checked: boolean }
  | { readonly ok: false; readonly reason: string };

export interface CheckOptions {
  /** The commit the check is of. Its expectations (a model's digest, the template a link is relative to) are its own build's, so they hold against no other. */
  readonly commit: string;
  /** Waits until the site serves a build steadily, as `awaitLiveSite` does. */
  readonly awaitSite: () => Promise<Outcome>;
  /** Identifies the deployment the site serves now: equal for two readings of one deployment, different once another has replaced it. */
  readonly deployment: () => Promise<string>;
  /** Runs the check against the site, resolving to whether it passed. */
  readonly run: () => Promise<boolean>;
}

/**
 * Checks a commit's build on the live site once it is served steadily. A newer push can deploy at any moment, before the check or under it, and a browser that meets two builds in one visit reports faults neither build has: Chromium and Firefox look for a new service worker even with the network cut, and in Firefox it installs and the later build takes over a page opened later. So a run that failed while its deployment was replaced says nothing about either, and the site is waited for again. Once a later build is live, the commit's is no longer there to check, and the later one is left to its own run, whose checks are of that build; a run that failed against an unchanged deployment is the result.
 * @param options - The commit, the wait, the reading of the deployment and the check.
 * @returns The live build and whether it was checked, or why the commit's build failed.
 */
export async function checkLiveSite(options: CheckOptions): Promise<Verdict> {
  const settled = await options.awaitSite();
  if (!settled.ok) {
    return settled;
  }
  const { build } = settled;
  if (build !== options.commit) {
    return { build, checked: false, ok: true };
  }
  const before = await options.deployment();
  if (await options.run()) {
    return { build, checked: true, ok: true };
  }

  return (await options.deployment()) === before
    ? { ok: false, reason: `the check failed against build ${build}` }
    : checkLiveSite(options);
}
