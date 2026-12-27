import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const LIVE_BUILD = join(import.meta.dirname, "..", "scripts", "live-build.sh");

/** The permissions of a stub the script runs: read and execute for everyone, write for the owner. */
const EXECUTABLE = 0o755;

const SITE_URL = "https://example.com/site/";

/** The build the stubbed site serves, as `version.json` and the page name it: forty hexadecimal digits, as a commit's. */
const SERVED = "0123456789abcdef0123456789abcdef01234567";

/** The page the CDN answers with for a file it does not hold. */
const NOT_FOUND_PAGE = "<!doctype html><title>404</title>";

const STUBS = mkdtempSync(join(tmpdir(), "live-build-stubs-"));
const SITES = mkdtempSync(join(tmpdir(), "live-build-sites-"));

/**
 * Stand-ins for the two network tools `scripts/live-build.sh` calls. `curl` serves `version.json` naming `STUB_SERVED` and every other path of the site from the directory `STUB_SITE`, as a CDN does: a file it holds is answered with 200 and the type of its extension, a file it does not hold with 404 and an HTML page. A file whose body is HTML is answered with 200 and `text/html`, as a CDN answers a path it rewrites to its page. `gh` answers the comparison API with `STUB_STATUS`.
 */
writeFileSync(
  join(STUBS, "curl"),
  `#!/bin/sh
out=""
url=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    -o) out="$2"; shift 2 ;;
    -w | --retry) shift 2 ;;
    -*) shift ;;
    *) url="$1"; shift ;;
  esac
done
case "$url" in
  *version.json*) printf '{"build":"%s"}' "$STUB_SERVED"; exit 0 ;;
esac
path="\${url#"$STUB_URL"}"
if [ ! -f "$STUB_SITE/$path" ]; then
  printf '%s' "$STUB_NOT_FOUND" > "$out"
  printf '404 text/html; charset=utf-8'
  exit 0
fi
cp "$STUB_SITE/$path" "$out"
if grep -q '^<!doctype html>' "$STUB_SITE/$path" && [ "\${path##*.}" != html ]; then
  printf '200 text/html; charset=utf-8'
  exit 0
fi
case "$path" in
  *.js) type=application/javascript ;;
  *.css) type=text/css ;;
  *.wasm) type=application/wasm ;;
  *.html) type=text/html ;;
  *) type=application/octet-stream ;;
esac
printf '200 %s' "$type"
`,
);
writeFileSync(join(STUBS, "gh"), "#!/bin/sh\nprintf '%s\\n' \"$STUB_STATUS\"\n");
chmodSync(join(STUBS, "curl"), EXECUTABLE);
chmodSync(join(STUBS, "gh"), EXECUTABLE);

afterAll(() => {
  rmSync(STUBS, { recursive: true, force: true });
  rmSync(SITES, { recursive: true, force: true });
});

/**
 * The MD5 digest of a body, which Workbox gives as a file's revision.
 * @param body - The file's content.
 * @returns The digest in lower-case hexadecimal.
 */
function md5(body: string): string {
  return createHash("md5").update(body).digest("hex");
}

/** Long enough for the script to read the site again after a read that found a fault. */
const SECOND_READS_SECONDS = 2;

/** A built site: each file's path below the site's root and its content. */
type Files = Readonly<Record<string, string>>;

/**
 * The files of a build as the app writes them: a page naming the build and the two hashed assets it references, a hashed file the service worker also precaches, and a service worker listing every file but itself and `version.json`, with the revision Workbox gives each.
 * @param unlisted - Files the service worker's manifest leaves out.
 * @returns The files by path.
 */
function build(unlisted: readonly string[] = []): Files {
  const page = `<!doctype html>
<html><head>
<script type="module" crossorigin src="/site/assets/index-AAAA1111.js"></script>
<link rel="stylesheet" crossorigin href="/site/assets/index-BBBB2222.css">
<meta content="${SERVED}" name="motes-build">
<link rel="manifest" href="/site/manifest.webmanifest">
</head><body></body></html>
`;
  const files: Record<string, string> = {
    "index.html": page,
    "assets/index-AAAA1111.js": "export const a = 1;\n",
    "assets/index-BBBB2222.css": "body { margin: 0; }\n",
    "assets/engine-CCCC3333.wasm": "wasm bytes",
    "icon.svg": "<svg></svg>",
    "manifest.webmanifest": "{}",
  };
  const manifest = Object.entries(files)
    .filter(([path]) => !unlisted.includes(path))
    .map(([path, body]) => `{url:"${path}",revision:"${md5(body)}"}`)
    .join(",");
  files["sw.js"] = `self.__precacheAndRoute([${manifest}]);\n`;

  return files;
}

/**
 * Writes a site's files to a fresh directory the curl stub serves.
 * @param files - The files by path.
 * @returns The directory.
 */
function serve(files: Files): string {
  const directory = mkdtempSync(join(SITES, "site-"));
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(dirname(join(directory, path)), { recursive: true });
    writeFileSync(join(directory, path), body);
  }

  return directory;
}

/** A site the script is run against. */
interface StubbedSite {
  /** The files the site holds; a build that is complete by default. */
  readonly files?: Files;
  /** How long the script may keep reading the site; one read by default. */
  readonly waitSeconds?: number;
}

/**
 * Runs the live-build script against a stubbed site.
 * @param command - The script's subcommand.
 * @param status - What the comparison API reports for the commit relative to the served build.
 * @param site - What the site holds and how long the script reads it.
 * @returns The exit status and both output streams.
 */
function liveBuild(command: "relation" | "wait", status: string, site: Readonly<StubbedSite> = {}) {
  const { files = build(), waitSeconds = 0 } = site;
  const result = spawnSync(LIVE_BUILD, [command, SITE_URL, "commit-sha"], {
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${STUBS}:${process.env.PATH ?? ""}`,
      GITHUB_REPOSITORY: "owner/repo",
      GITHUB_STEP_SUMMARY: "",
      MOTES_WAIT_SECONDS: String(waitSeconds),
      MOTES_POLL_SECONDS: "0",
      STUB_SERVED: SERVED,
      STUB_STATUS: status,
      STUB_SITE: serve(files),
      STUB_URL: SITE_URL,
      STUB_NOT_FOUND: NOT_FOUND_PAGE,
    },
  });

  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

/**
 * The files of the build without one.
 * @param path - The file to leave out.
 * @returns The remaining files.
 */
function without(path: string): Files {
  return Object.fromEntries(Object.entries(build()).filter(([name]) => name !== path));
}

describe("scripts/live-build.sh", () => {
  it("accepts a live build that is the commit or newer and rejects an older one", () => {
    const identical = liveBuild("wait", "identical");
    expect(identical.code).toBe(0);
    expect(identical.stdout).toContain("the commit itself");
    const newer = liveBuild("wait", "behind");
    expect(newer.code).toBe(0);
    expect(newer.stdout).toContain("a descendant of commit-sha");
    const older = liveBuild("wait", "ahead");
    expect(older.code).toBe(1);
    expect(older.stderr).toContain("commit-sha was not live");
    expect(older.stderr).toContain(SERVED);
    expect(liveBuild("wait", "diverged").code).toBe(1);
  });

  it("names the relation of the live build to the commit", () => {
    expect(liveBuild("relation", "behind").stdout).toBe(`served=${SERVED}\nlive=newer\n`);
    expect(liveBuild("relation", "ahead").stdout).toBe(`served=${SERVED}\nlive=older\n`);
  });

  describe("waiting for the build's files", () => {
    it("reports every file of the precache manifest and page once all are served", () => {
      const result = liveBuild("wait", "identical");
      expect(result.code).toBe(0);
      expect(result.stdout).toContain(`with all ${String(Object.keys(build()).length - 1)} files`);
    });

    it("fails, naming a precached file the site answers 404 for, while the version is live", () => {
      const result = liveBuild("wait", "identical", {
        files: without("assets/engine-CCCC3333.wasm"),
      });
      expect(result.code).toBe(1);
      expect(result.stderr).toContain("assets/engine-CCCC3333.wasm: answered 404");
    });

    it("fails for a script a page references that the CDN answers with its HTML page, as a stale cached 404 is served", () => {
      const result = liveBuild("wait", "identical", {
        files: { ...build(), "assets/index-AAAA1111.js": NOT_FOUND_PAGE },
      });
      expect(result.code).toBe(1);
      expect(result.stderr).toContain(
        "assets/index-AAAA1111.js: answered 200 with content type text/html",
      );
    });

    it("fails for a file the page references that the precache manifest does not list", () => {
      const files = Object.fromEntries(
        Object.entries(build(["assets/index-BBBB2222.css"])).filter(
          ([name]) => name !== "assets/index-BBBB2222.css",
        ),
      );
      const result = liveBuild("wait", "identical", { files });
      expect(result.code).toBe(1);
      expect(result.stderr).toContain("assets/index-BBBB2222.css: answered 404");
    });

    it("fails for a file whose content is not the one the manifest's revision names", () => {
      const result = liveBuild("wait", "identical", {
        files: { ...build(), "icon.svg": "<svg>old</svg>" },
      });
      expect(result.code).toBe(1);
      expect(result.stderr).toContain("icon.svg: content has digest");
    });

    it("goes on refusing a file the page references whose content is not the manifest's", () => {
      const files = { ...build(), "assets/index-AAAA1111.js": "export const a = 2;\n" };
      const result = liveBuild("wait", "identical", {
        files,
        waitSeconds: SECOND_READS_SECONDS,
      });
      expect(result.code).toBe(1);
      expect(result.stderr).toContain("assets/index-AAAA1111.js: content has digest");
    });

    it("fails for a page of another build than the one served", () => {
      const page = (build()["index.html"] ?? "").replace(SERVED, "f".repeat(SERVED.length));
      const files = { ...build(), "index.html": page };
      const result = liveBuild("wait", "identical", { files });
      expect(result.code).toBe(1);
      expect(result.stderr).toContain("index.html: names build");
    });

    it("fails loudly when the service worker holds no precache manifest", () => {
      const result = liveBuild("wait", "identical", {
        files: { ...build(), "sw.js": "self.skipWaiting();\n" },
      });
      expect(result.code).toBe(1);
      expect(result.stderr).toContain("holds no precache manifest");
    });

    it("fails when there is no service worker to list the files", () => {
      const result = liveBuild("wait", "identical", { files: without("sw.js") });
      expect(result.code).toBe(1);
      expect(result.stderr).toContain("sw.js: answered 404");
    });
  });
});
