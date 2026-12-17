import { setTimeout as sleep } from "node:timers/promises";
import { pythonRuntime } from "../app/python-runtime.ts";
import { VERSION_FILE } from "../app/src/offline/paths.ts";
import {
  REQUEST_TIMEOUT_MS,
  awaitLiveSite,
  liveSiteFiles,
  type Fetched,
} from "./live-site-ready.ts";

/**
 * Holds a job back until the deployed site is serving, so the browser checks start against a host that has settled.
 *
 * Usage: `node scripts/await-live-site.ts <site-url> <expected-build>`, where the site's address ends in `/` and the build is the commit the deployed `version.json` must name. The files are the document, the version file, the service worker and every file of the Python runtime the build lists (`pythonRuntime()`), so the wheel the app fetches is the build's own and the motes-pyodide artifact must have been downloaded to where `pnpm build:pyodide` puts it. Exits 1 with the last fault seen when the site has not answered correctly within the bounded rounds.
 */
const HTTP_OK = 200;
const [site, expectedBuild] = process.argv.slice(2);
if (site === undefined || expectedBuild === undefined || !site.endsWith("/")) {
  throw new Error("usage: node scripts/await-live-site.ts <site-url ending in /> <expected-build>");
}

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

const outcome = await awaitLiveSite({
  expectedBuild,
  fetchFile,
  files: liveSiteFiles(pythonRuntime().files),
  site,
  sleep: async (ms) => {
    await sleep(ms);
  },
});
if (outcome.ok) {
  console.log(
    `${site} served build ${expectedBuild} and every file in ${String(outcome.rounds)} rounds`,
  );
} else {
  console.error(outcome.reason);
  process.exitCode = 1;
}
