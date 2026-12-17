import { PYODIDE_DIRECTORY, SERVICE_WORKER_FILE, VERSION_FILE } from "../app/src/offline/paths.ts";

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
  { readonly ok: true; readonly rounds: number } | { readonly ok: false; readonly reason: string };

export interface AwaitOptions {
  /** The address of the site, ending in `/`. */
  readonly site: string;
  /** The build the version file must name. */
  readonly expectedBuild: string;
  /** The files to request, below the site's address; the empty path is the document. */
  readonly files: readonly string[];
  /** Requests a file. The version file's answer carries its build. Rejects when the host cannot be reached. */
  readonly fetchFile: (url: string) => Promise<Fetched>;
  readonly sleep: (ms: number) => Promise<void>;
  readonly consecutiveRounds?: number;
  readonly maxRounds?: number;
  readonly intervalMs?: number;
}

/**
 * The files the deployed app needs a first visit to be able to cache everything and then run offline, below the site's address: the document, the file that names the build, the service worker's script and every file of the Python runtime (Pyodide's and the motes wheel), all from the lists the build and the app use.
 * @param runtimeFiles - The files of the Python runtime as `pythonRuntime()` of the build lists them.
 * @returns The paths, the document first.
 */
export function liveSiteFiles(
  runtimeFiles: readonly { readonly name: string }[],
): readonly string[] {
  return [
    "",
    VERSION_FILE,
    SERVICE_WORKER_FILE,
    ...runtimeFiles.map(({ name }) => `${PYODIDE_DIRECTORY}${name}`),
  ];
}

/**
 * Describes why one file does not yet count as served, or says nothing when it does.
 * @param url - The file's address.
 * @param fetched - What it came back with.
 * @param expectedBuild - The build the version file must name.
 * @param isVersion - Whether the file is the version file.
 * @returns The fault, or undefined when the file is served as expected.
 */
function fault(
  url: string,
  fetched: Fetched,
  expectedBuild: string,
  isVersion: boolean,
): string | undefined {
  if (fetched.status !== HTTP_OK) {
    return `${url}: answered ${String(fetched.status)}`;
  }
  if (isVersion && fetched.build !== expectedBuild) {
    return `${url}: names build ${String(fetched.build)}, not the expected ${expectedBuild}`;
  }

  return undefined;
}

/**
 * Requests every file of the site in rounds until all of them answer 200, with the version file naming the expected build, for the required number of rounds in a row. A host still answering 503 after a deployment, or still serving an earlier build, is waited out; a site that does not settle within the bounded rounds fails with the last fault seen. The strict fault check of the browser spec stays as it is: this only keeps it from starting while a deployment is settling.
 * @param options - The site, the expected build, the files and the means of requesting and waiting.
 * @returns Ready after the rounds in a row, or the last fault when the bound is exceeded.
 */
export async function awaitLiveSite(options: AwaitOptions): Promise<Outcome> {
  const required = options.consecutiveRounds ?? CONSECUTIVE_ROUNDS;
  const maxRounds = options.maxRounds ?? MAX_ROUNDS;
  const intervalMs = options.intervalMs ?? INTERVAL_MS;

  /** One file's fault, or undefined when it is served as expected; a host that cannot be reached is a fault. */
  const check = async (file: string): Promise<string | undefined> => {
    const url = `${options.site}${file}`;
    try {
      return fault(url, await options.fetchFile(url), options.expectedBuild, file === VERSION_FILE);
    } catch (error) {
      return `${url}: unreachable (${error instanceof Error ? error.message : String(error)})`;
    }
  };

  const round = async (number: number, streak: number, last: string): Promise<Outcome> => {
    const found = (await Promise.all(options.files.map(check))).filter(
      (fileFault) => fileFault !== undefined,
    );
    const steady = found.length === 0 ? streak + 1 : 0;
    if (steady >= required) {
      return { ok: true, rounds: number };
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

  return round(1, 0, "no request was made");
}
