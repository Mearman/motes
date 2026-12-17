import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const WAIT_SCRIPT = join(import.meta.dirname, "..", "scripts", "wait-for-npm-version.sh");

/** The permissions of a stub the script runs: read and execute for everyone, write for the owner. */
const EXECUTABLE = 0o755;

/** The attempts the registry stub answers "not found" or without the version before it lists it. */
const ATTEMPTS_BEFORE_LISTED = 3;

/** The wait limit of a run that must reach the listing attempt: success ends the loop on that attempt whatever time it took, so the limit only has to exceed any plausible spawn time and is never reached, as the script's own default is not by a version that is listed. */
const LISTED_WAIT_SECONDS = 600;

/** How long each stub request takes, in seconds: a loaded runner spawns slowly, and two of these before the listing attempt put more than a whole second on the script's clock. */
const REQUEST_SECONDS = 0.6;

/**
 * A stand-in for `curl` that plays the registry. Each call takes `STUB_DELAY` seconds and is counted in `STUB_COUNT`. A request whose URL carries no query string is answered from the cache, which never lists the version, as the CDN does for five minutes after a publish; a request with a query string reaches the origin, which lists the version from the call numbered `STUB_LISTED_FROM` on and answers 404 until then.
 */
const STUBS = mkdtempSync(join(tmpdir(), "wait-for-npm-stubs-"));
writeFileSync(
  join(STUBS, "curl"),
  `#!/bin/sh
for last; do :; done
sleep "$STUB_DELAY"
count=$(($(cat "$STUB_COUNT" 2> /dev/null || echo 0) + 1))
echo "$count" > "$STUB_COUNT"
case "$last" in
  *\\?*)
    if [ "$count" -ge "$STUB_LISTED_FROM" ]; then
      printf '{"versions":{"1.0.0":{},"%s":{}}}' "$STUB_VERSION"
    else
      echo "curl: (22) The requested URL returned error: 404" >&2
      exit 22
    fi
    ;;
  *) printf '{"versions":{"1.0.0":{}}}' ;;
esac
`,
);
chmodSync(join(STUBS, "curl"), EXECUTABLE);

afterAll(() => {
  rmSync(STUBS, { recursive: true, force: true });
});

/**
 * Runs the wait script against the registry stub.
 * @param listedFrom - The call number from which the origin lists the version.
 * @param waitSeconds - The script's wait limit.
 * @returns The exit status, both output streams and how many requests were made.
 */
function waitFor(listedFrom: number, waitSeconds: number) {
  const count = join(STUBS, `count-${String(listedFrom)}-${String(waitSeconds)}`);
  const result = spawnSync(WAIT_SCRIPT, ["@scope/pkg", "2.0.0"], {
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${STUBS}:${process.env.PATH ?? ""}`,
      MOTES_WAIT_SECONDS: String(waitSeconds),
      MOTES_POLL_SECONDS: "0",
      STUB_COUNT: count,
      STUB_DELAY: String(REQUEST_SECONDS),
      STUB_LISTED_FROM: String(listedFrom),
      STUB_VERSION: "2.0.0",
    },
  });
  const requests = spawnSync("cat", [count], { encoding: "utf8" }).stdout.trim();

  return {
    code: result.status,
    stdout: result.stdout,
    stderr: result.stderr,
    requests: Number(requests),
  };
}

describe("wait-for-npm-version.sh", () => {
  it("keeps asking until the origin lists the version, through a cached answer that does not", () => {
    const result = waitFor(ATTEMPTS_BEFORE_LISTED, LISTED_WAIT_SECONDS);
    expect(result.code).toBe(0);
    expect(result.stdout).toContain("@scope/pkg@2.0.0 is listed");
    expect(result.requests).toBe(ATTEMPTS_BEFORE_LISTED);
  });

  it("fails loudly when the version is never listed within the wait", () => {
    const result = waitFor(Number.MAX_SAFE_INTEGER, 0);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("@scope/pkg@2.0.0 was not listed by the registry");
    expect(result.stderr).toContain("404");
  });
});
