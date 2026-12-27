import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, posix, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { basePathFrom } from "../base-path.ts";
import { NEVER_CACHED } from "../offline-assets.ts";
import { pythonRuntime } from "../python-runtime.ts";
import { PYODIDE_DIRECTORY, VERSION_FILE } from "../src/offline/paths.ts";
import { precacheEntries, REVISION_PARAMETER } from "../src/offline/precache-manifest.ts";
import { serviceWorkerHost } from "./support/service-worker-host.ts";

/** The app's build, which this check reads: `pnpm --filter motes-app build` writes it. */
const DIST = join(import.meta.dirname, "..", "dist");
const SERVICE_WORKER = join(DIST, "sw.js");
/** The TypeScript library declarations the palette worker loads, one chunk per file, read from the package the build bundles them from. */
const TYPESCRIPT_LIBRARY = join(
  import.meta.dirname,
  "..",
  "..",
  "node_modules",
  "typescript",
  "lib",
);
/** A library declaration file's name, and the name of the chunk the build makes of it: the file's name up to `.ts`, a hash, `.js`. */
const LIBRARY_FILE = /^(?<chunk>lib\..+\.d)\.ts$/u;
/** The palette worker's built script. */
const PALETTE_WORKER = /^assets\/palette\.worker-[\w-]+\.js$/u;
/** The files a built script names as modules to load: a static import, a re-export or a dynamic import of a relative path. */
const MODULE_REFERENCE = /(?:\bfrom|\bimport)\s*\(?\s*[`'"](?<path>\.{1,2}\/[^`'"]+\.js)[`'"]/gu;
/** Where the build under test is served from: an origin of no consequence and the base path it was built for. */
const SERVED_AT = new URL(basePathFrom(process.env), "https://motes.invalid/");

/**
 * Every file the build wrote, by its path below the build's root.
 * @returns The paths, with `/` separators.
 */
function builtFiles(): string[] {
  return readdirSync(DIST, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(DIST, join(entry.parentPath, entry.name)).replaceAll("\\", "/"));
}

/**
 * The service worker's source, read once the build is known to exist.
 * @returns The generated `sw.js`.
 * @throws Error when the app has not been built, which is a failure of this check, never a skip.
 */
function serviceWorker(): string {
  if (!existsSync(SERVICE_WORKER)) {
    throw new Error(
      `no service worker at ${SERVICE_WORKER}: run pnpm --filter motes-app build first`,
    );
  }

  return readFileSync(SERVICE_WORKER, "utf8");
}

/**
 * The files the generated service worker precaches, read from its precache manifest.
 * @param source - The service worker's source.
 * @returns The precached paths.
 */
function precached(source: string): string[] {
  return precacheEntries(source, SERVED_AT.href).map((entry) =>
    entry.url.slice(SERVED_AT.href.length),
  );
}

/**
 * The pattern of the route the generated service worker serves from a cache: the regular expression literal of the last route registered (`register(/pattern/flags, new Strategy(...))`) before the strategy that names that cache, however Workbox's code is minified or inlined.
 * @param source - The service worker's source.
 * @param cache - The cache's name.
 * @returns The route's pattern, or `undefined` when no route serves from that cache.
 */
function routeTo(source: string, cache: string): RegExp | undefined {
  const naming = source.indexOf(`cacheName:"${cache}"`);
  if (naming < 0) {
    return undefined;
  }
  const routes = [
    ...source.slice(0, naming).matchAll(/\(\/(?<body>(?:\\.|[^/\\\n])+)\/(?<flags>[a-z]*),new /gu),
  ];
  const last = routes.at(-1)?.groups;

  return last?.body === undefined ? undefined : new RegExp(last.body, last.flags);
}

/**
 * Every built script a script loads, directly or through the scripts it loads.
 * @param entry - The script's path below the build's root.
 * @returns The paths of the scripts it reaches, itself excluded.
 */
function reachableFrom(entry: string): Set<string> {
  const reached = new Set<string>();
  const pending = [entry];
  for (let current = pending.pop(); current !== undefined; current = pending.pop()) {
    for (const match of readFileSync(join(DIST, current), "utf8").matchAll(MODULE_REFERENCE)) {
      const path = posix.join(posix.dirname(current), match.groups?.path ?? "");
      if (path !== entry && !reached.has(path)) {
        reached.add(path);
        pending.push(path);
      }
    }
  }

  return reached;
}

describe("the offline coverage of the app's build", () => {
  const source = serviceWorker();
  const runtime = pythonRuntime();
  const runtimePaths = runtime.files.map((file) => `${PYODIDE_DIRECTORY}${file.name}`);
  const files = builtFiles();

  it("precaches every built file except the runtime-cached Python files and those never cached", () => {
    const covered = new Set([...precached(source), ...runtimePaths]);
    const uncovered = files.filter(
      (file) => !covered.has(file) && !NEVER_CACHED.some(({ pattern }) => pattern.test(file)),
    );
    expect(uncovered).toEqual([]);
  });

  it("precaches only files the build wrote, and the shell's entry points among them", () => {
    const entries = precached(source);
    expect(entries).toEqual(expect.arrayContaining(["index.html", "manifest.webmanifest"]));
    expect(entries.filter((entry) => !files.includes(entry))).toEqual([]);
    expect(entries.some((entry) => entry.endsWith(".wasm"))).toBe(true);
  });

  it("gives every precached file the revision of the content the build wrote", () => {
    const entries = precacheEntries(source, SERVED_AT.href);
    expect(entries).not.toEqual([]);
    const expected = entries.map(({ url }) => {
      const content = readFileSync(join(DIST, url.slice(SERVED_AT.href.length)));
      const key = new URL(url);
      key.searchParams.set(REVISION_PARAMETER, createHash("md5").update(content).digest("hex"));

      return key.href;
    });
    expect(entries.map(({ key }) => key)).toEqual(expected);
  });

  it("builds every Python runtime file and caches each in the runtime's cache on first request", () => {
    expect(runtimePaths.filter((path) => !files.includes(path))).toEqual([]);
    const route = routeTo(source, runtime.cache);
    if (route === undefined) {
      throw new Error(`the service worker serves nothing from ${runtime.cache}`);
    }
    expect(runtimePaths.filter((path) => !route.test(new URL(path, SERVED_AT).href))).toEqual([]);
  });

  it("looks up no file under the address it was requested at, which Chromium can answer with a body it then drops", async () => {
    const ask = serviceWorkerHost(source, SERVED_AT.href);
    const addresses = [...precached(source), ...runtimePaths].map(
      (path) => new URL(path, SERVED_AT).href,
    );
    const answered = await Promise.all(
      addresses.map(async (address) => ({ address, key: await ask(address) })),
    );
    expect(
      answered.filter(({ address, key }) => !key.startsWith(`${address}?`)).map(({ key }) => key),
    ).toEqual([]);
  });

  it("gives the page the cache name the service worker serves the Python runtime from", () => {
    const pages = files.filter((file) => file.startsWith("assets/") && file.endsWith(".js"));
    const naming = pages.filter((file) =>
      readFileSync(join(DIST, file), "utf8").includes(runtime.cache),
    );
    expect(naming).not.toEqual([]);
  });

  it("names the build in version.json and the page's meta tag", () => {
    const version: unknown = JSON.parse(readFileSync(join(DIST, VERSION_FILE), "utf8"));
    if (
      typeof version !== "object" ||
      version === null ||
      !("build" in version) ||
      typeof version.build !== "string"
    ) {
      throw new Error(`${VERSION_FILE} names no build`);
    }
    expect(version.build).not.toBe("");
    expect(readFileSync(join(DIST, "index.html"), "utf8")).toContain(
      `<meta content="${version.build}" name="motes-build">`,
    );
  });
});

describe("the offline coverage of the palette worker", () => {
  const entries = precached(serviceWorker());
  const workers = builtFiles().filter((file) => PALETTE_WORKER.test(file));

  it("precaches the worker's script, which the build writes once", () => {
    expect(workers).toHaveLength(1);
    expect(entries).toEqual(expect.arrayContaining(workers));
  });

  it("precaches every script the worker loads, a chunk of each TypeScript library declaration among them", () => {
    const reached = [...reachableFrom(workers[0] ?? "")];
    const chunks = readdirSync(TYPESCRIPT_LIBRARY).flatMap(
      (file) => LIBRARY_FILE.exec(file)?.groups?.chunk ?? [],
    );
    // The package holding no declarations would make the next assertion pass for nothing.
    expect(chunks).not.toEqual([]);
    expect(
      chunks.filter(
        (chunk) =>
          !reached.some((path) => path.startsWith(`assets/${chunk}-`) && path.endsWith(".js")),
      ),
    ).toEqual([]);
    expect(reached.filter((path) => !entries.includes(path))).toEqual([]);
  });
});
