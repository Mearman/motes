import { spawnSync } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { pythonRuntime } from "../app/python-runtime.ts";
import { SERVICE_WORKER_FILE, VERSION_FILE } from "../app/src/offline/paths.ts";
import {
  REQUEST_TIMEOUT_MS,
  awaitLiveSite,
  checkLiveSite,
  liveSiteFiles,
  type Fetched,
} from "./live-site-ready.ts";

/**
 * Runs a check of the deployed site once the site is serving steadily, so the browsers start against a host that has settled, and runs it again when another deployment replaced the site under a run that failed.
 *
 * Usage: `node scripts/check-live-site.ts <site-url> <expected-build> <command> [argument...]`, where the site's address ends in `/` and the build is the commit the deployed `version.json` must name, or an ancestor of the one it names: a newer push can deploy while the job is queued, and its build is then the one the checks run against. `GH_TOKEN`, `GITHUB_API_URL` and `GITHUB_REPOSITORY` name the repository whose history relates the two. The files are the document, the version file, the service worker, every file it precaches and every file of the Python runtime the build lists (`pythonRuntime()`), so the wheel the app fetches is the build's own and the motes-pyodide artifact must have been downloaded to where `pnpm build:pyodide` puts it. Exits 1 with the last fault seen when the site has not answered correctly within the bounded rounds, and when the command fails against a deployment that did not change.
 */
const HTTP_OK = 200;
const [site, expectedBuild, command, ...commandArguments] = process.argv.slice(2);
if (
  site === undefined ||
  expectedBuild === undefined ||
  command === undefined ||
  !site.endsWith("/")
) {
  throw new Error(
    "usage: node scripts/check-live-site.ts <site-url ending in /> <expected-build> <command> [argument...]",
  );
}

/**
 * Reads a variable the workflow must set.
 * @param name - The variable's name.
 * @returns Its value.
 */
function required(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === "") {
    throw new Error(`${name} is not set`);
  }

  return value;
}

const comparisons = `${required("GITHUB_API_URL")}/repos/${required("GITHUB_REPOSITORY")}/compare`;
const token = required("GH_TOKEN");

/**
 * Whether a build's commit descends from the expected build's, by the repository's own comparison of the two.
 * @param build - The build the site serves.
 * @returns True when it is a later one.
 */
const isLater = async (build: string): Promise<boolean> => {
  const response = await fetch(`${comparisons}/${expectedBuild}...${build}`, {
    headers: { accept: "application/vnd.github+json", authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (response.status !== HTTP_OK) {
    throw new Error(`comparing build ${build} answered ${String(response.status)}`);
  }
  const body: unknown = await response.json();

  return typeof body === "object" && body !== null && "status" in body && body.status === "ahead";
};

/**
 * Requests one file of the site, reading the build from the version file's body.
 * @param url - The file's address.
 * @returns The status, and the build when the body names one.
 */
async function fetchFile(url: string): Promise<Fetched> {
  const response = await fetch(url, {
    cache: "no-store",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (response.status !== HTTP_OK || !url.endsWith(VERSION_FILE)) {
    await response.body?.cancel();

    return { status: response.status };
  }
  const body: unknown = await response.json();
  const build =
    typeof body === "object" && body !== null && "build" in body && typeof body.build === "string"
      ? body.build
      : undefined;

  return { build, status: response.status };
}

/**
 * Reads the text of one file of the site.
 * @param file - The file's path below the site's address.
 * @returns The text.
 * @throws When the site does not answer with the file.
 */
const siteText = async (file: string): Promise<string> => {
  const response = await fetch(`${site}${file}`, {
    cache: "no-store",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (response.status !== HTTP_OK) {
    throw new Error(`${site}${file}: answered ${String(response.status)}`);
  }

  return response.text();
};

/**
 * Identifies the deployment the site serves now by the version file and the service worker's script, whose precache manifest holds the revision of every page. Both are read because the host caches each file apart, and a browser can meet the new script while the old version file is still answered.
 * @returns The bodies of the two files.
 */
const deployment = async (): Promise<string> => {
  const bodies = await Promise.all(
    [VERSION_FILE, SERVICE_WORKER_FILE].map(async (file) => siteText(file)),
  );

  return bodies.join("\n");
};

const outcome = await checkLiveSite({
  awaitSite: async () => {
    const settled = await awaitLiveSite({
      expectedBuild,
      fetchFile,
      isLater,
      listFiles: async () =>
        liveSiteFiles(site, await siteText(SERVICE_WORKER_FILE), pythonRuntime().files),
      site,
      sleep: async (ms) => {
        await sleep(ms);
      },
    });
    if (settled.ok) {
      console.log(
        `${site} served build ${settled.build} and every file in ${String(settled.rounds)} rounds; the check runs against it`,
      );
    }

    return settled;
  },
  deployment,
  run: async () => {
    const { error, status } = spawnSync(command, commandArguments, { stdio: "inherit" });
    if (error !== undefined) {
      throw error;
    }

    return Promise.resolve(status === 0);
  },
});
if (!outcome.ok) {
  console.error(outcome.reason);
  process.exitCode = 1;
}
