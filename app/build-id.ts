import { execFileSync } from "node:child_process";

/**
 * Names the build, so a deployment can be told apart from the one before it: `MOTES_BUILD_ID` when set (the update check builds two versions of one commit with it), else the commit CI builds (`GITHUB_SHA`), else the checkout's `HEAD`. The page shows it, `version.json` and a `motes-build` meta tag carry it, and the deployed-site check waits for it to equal the commit it verifies.
 * @param environment - The process environment.
 * @returns The build's id.
 */
export function buildIdFrom(environment: Readonly<Record<string, string | undefined>>): string {
  const named = environment.MOTES_BUILD_ID ?? environment.GITHUB_SHA;
  if (named !== undefined && named !== "") {
    return named;
  }

  return execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
}
