import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { extname, join } from "node:path";
import { build } from "esbuild";
import { expect } from "@playwright/test";
import { test } from "./support/stall-diagnostics.ts";
import { watchWorkers } from "./support/worker-failures.ts";
import type { Tripwire } from "./support/worker-failures.ts";
import type { Page } from "@playwright/test";
import {
  storedBaselineSeeds,
  storedBaselines,
  storedManifest,
  storedSearches,
} from "../packages/motes-wasm/test/stored-goldens.ts";

/**
 * The WebAssembly package's browser build, loaded as a module on a page and in a module worker, must reproduce the committed golden worlds of the Rust engine bit for bit in every engine, and every registered model's baseline and the search goldens through the plain-data API. It needs the package built first (`pnpm build:wasm`).
 */

const PACKAGE = join(import.meta.dirname, "..", "packages", "motes-wasm");
const BUILT = join(PACKAGE, "pkg");
const OK = 200;
const NOT_FOUND = 404;
const POLL_MS = 100;
/** Building every golden world through its ticks several times over is quick, so this only guards against a hang in a slow engine. */
const COMPUTE_MS = 120_000;
const TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".wasm": "application/wasm",
};

/**
 * Serves the bundled entry, the package's WebAssembly module and an empty page from a local origin, so the module is fetched over HTTP as a bundler's output would be.
 * @param bundle - The bundled entry.
 * @returns The origin and a function that stops the server.
 */
async function serve(bundle: string): Promise<{ origin: string; close: () => Promise<void> }> {
  const server = createServer((request, response) => {
    const path = new URL(request.url ?? "/", "http://localhost").pathname;
    const respond = (body: string | Buffer, file: string): void => {
      response.writeHead(OK, {
        "content-type": TYPES[extname(file)] ?? "application/octet-stream",
      });
      response.end(body);
    };
    if (path === "/") {
      respond("<!doctype html><title>motes-wasm</title>", "index.html");
    } else if (path === "/entry.js") {
      respond(bundle, path);
    } else if (path === "/wasm/motes_wasm_bg.wasm") {
      readFile(join(BUILT, path)).then(
        (bytes) => {
          respond(bytes, path);
        },
        () => {
          response.writeHead(NOT_FOUND).end();
        },
      );
    } else {
      response.writeHead(NOT_FOUND).end();
    }
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const address: AddressInfo | string | null = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("the server has no port");
  }

  return {
    close: async () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (error === undefined) {
            resolve();
          } else {
            reject(error);
          }
        });
      }),
    origin: `http://127.0.0.1:${String(address.port)}`,
  };
}

/** The one method a page and a worker share that the test needs: evaluating an expression. */
interface Scope {
  evaluate: (expression: string) => Promise<unknown>;
}

/**
 * Waits for the entry to publish its result in a page or worker, failing at once with the worker's or the page's own failure: a worker that fails to load or throws, or a renderer that crashes, never publishes, and a read of a worker in a crashed page is never answered, so the poll alone would wait out its limit and say only that the result never came.
 * @param scope - The page or worker.
 * @param name - The global the entry publishes.
 * @param wire - The page's wire.
 * @returns What it computed.
 */
async function published(scope: Readonly<Scope>, name: string, wire: Tripwire): Promise<unknown> {
  await wire.during(
    expect
      .poll(async () => scope.evaluate(`globalThis.${name} !== undefined`), {
        intervals: [POLL_MS],
        timeout: COMPUTE_MS,
      })
      .toBe(true),
  );

  return wire.during(scope.evaluate(`globalThis.${name}`));
}

/**
 * Bundles a test entry against the package's browser build.
 * @param entry - The entry's file name in the package's test directory.
 * @returns The bundle.
 */
async function bundled(entry: string): Promise<string> {
  const result = await build({
    alias: { "@mearman/motes-wasm": join(BUILT, "browser.js") },
    bundle: true,
    define: { BASELINE_SEEDS: JSON.stringify(storedBaselineSeeds()) },
    entryPoints: [join(PACKAGE, "test", entry)],
    format: "esm",
    platform: "browser",
    target: "es2023",
    write: false,
  });
  const bundle = result.outputFiles[0]?.text;
  if (bundle === undefined) {
    throw new Error("the bundle produced no output");
  }

  return bundle;
}

/**
 * Runs a bundled entry in a module worker and then on the page, and returns what each published.
 * @param page - The page.
 * @param entry - The entry's file name.
 * @param name - The global it publishes.
 * @returns The worker's result and the page's.
 */
async function computeInWorkerAndPage(
  page: Page,
  entry: string,
  name: string,
): Promise<readonly [unknown, unknown]> {
  const server = await serve(await bundled(entry));
  try {
    const wire = await watchWorkers(page);
    await page.goto(`${server.origin}/`);
    const workerStarted = page.waitForEvent("worker");
    await page.evaluate('new Worker("/entry.js", { type: "module" })');
    const worker = await wire.during(workerStarted);
    const inWorker = await published(
      { evaluate: async (expression) => worker.evaluate<unknown>(expression) },
      name,
      wire,
    );
    await wire.during(page.addScriptTag({ type: "module", url: "/entry.js" }));
    const onPage = await published(
      { evaluate: async (expression) => page.evaluate<unknown>(expression) },
      name,
      wire,
    );

    return [inWorker, onPage];
  } finally {
    await server.close();
  }
}

test("the browser build reproduces every golden world on a page and in a module worker", async ({
  page,
}) => {
  test.setTimeout(COMPUTE_MS + COMPUTE_MS);
  const golden = storedManifest().worlds;
  const [inWorker, onPage] = await computeInWorkerAndPage(
    page,
    "browser-entry.ts",
    "motesGoldenWorlds",
  );
  expect(inWorker).toEqual(golden);
  expect(onPage).toEqual(golden);
});

test("the browser build reproduces every model baseline and search golden on a page and in a module worker", async ({
  page,
}) => {
  test.setTimeout(COMPUTE_MS + COMPUTE_MS);
  const stored = storedSearches();
  const expected = {
    baselines: storedBaselines(),
    logsMatchText: true,
    numeric: stored.numeric,
    searches: stored.searches,
  };
  const [inWorker, onPage] = await computeInWorkerAndPage(
    page,
    "browser-models-entry.ts",
    "motesGoldenModels",
  );
  expect(inWorker).toEqual(expected);
  expect(onPage).toEqual(expected);
});
