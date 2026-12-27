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
 * The module a worker runs: the entry, and then a message with what the entry published in the worker. The body of a module runs only once its imports have finished, so the message carries the finished result.
 * @param name - The global the entry publishes.
 * @returns The module's text.
 */
function workerModule(name: string): string {
  return `import "/entry.js";\npostMessage(globalThis.${name});\n`;
}

/**
 * Serves the bundled entry, the worker that runs it, the package's WebAssembly module and an empty page from a local origin, so the module is fetched over HTTP as a bundler's output would be.
 * @param bundle - The bundled entry.
 * @param name - The global the entry publishes.
 * @returns The origin and a function that stops the server.
 */
async function serve(
  bundle: string,
  name: string,
): Promise<{ origin: string; close: () => Promise<void> }> {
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
    } else if (path === "/worker.js") {
      respond(workerModule(name), path);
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

/** The page's global that holds what the worker's message carried. */
const FROM_WORKER = "motesFromWorker";

/**
 * Waits for a result to be published on the page, by the entry it ran or by its worker's message, failing at once with the worker's or the page's own failure: a worker that fails to load or throws, or a renderer that crashes, never publishes, so the poll alone would wait out its limit and say only that the result never came.
 * @param page - The page.
 * @param name - The global that holds the result.
 * @param wire - The page's wire.
 * @returns What it computed.
 */
async function published(page: Page, name: string, wire: Tripwire): Promise<unknown> {
  await wire.during(
    expect
      .poll(async () => page.evaluate<boolean>(`globalThis.${name} !== undefined`), {
        intervals: [POLL_MS],
        timeout: COMPUTE_MS,
      })
      .toBe(true),
  );

  return wire.during(page.evaluate<unknown>(`globalThis.${name}`));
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
 * Runs a bundled entry in a module worker and then on the page, and returns what each published. The worker computes in one long task, and Playwright's Firefox crashes the page when a script is evaluated in a worker busy in one, so the worker sends its result to the page and only the page is read.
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
  const server = await serve(await bundled(entry), name);
  try {
    const wire = await watchWorkers(page);
    await page.goto(`${server.origin}/`);
    await page.evaluate(
      `new Worker("/worker.js", { type: "module" }).onmessage = (event) => { globalThis.${FROM_WORKER} = event.data; }`,
    );
    const inWorker = await published(page, FROM_WORKER, wire);
    await wire.during(page.addScriptTag({ type: "module", url: "/entry.js" }));
    const onPage = await published(page, name, wire);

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
