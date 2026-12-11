import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { extname, join } from "node:path";
import { build } from "esbuild";
import { expect, test } from "@playwright/test";

/**
 * The WebAssembly package's browser build, loaded as a module on a page and in a module worker, must reproduce the committed golden worlds of the Rust engine bit for bit in every engine. It needs the package built first (`pnpm build:wasm`).
 */

const PACKAGE = join(import.meta.dirname, "..", "packages", "motes-wasm");
const BUILT = join(PACKAGE, "pkg");
const GOLDEN = join(import.meta.dirname, "..", "crates", "motes", "tests", "golden", "worlds.json");
const OK = 200;
const NOT_FOUND = 404;
const POLL_MS = 100;
/** Building five worlds through sixty ticks several times over is quick, so this only guards against a hang in a slow engine. */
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
 * Waits for the entry to publish its result in a page or worker.
 * @param scope - The page or worker.
 * @returns The golden worlds it computed.
 */
async function published(scope: Readonly<Scope>): Promise<unknown> {
  await expect
    .poll(async () => scope.evaluate("globalThis.motesGoldenWorlds !== undefined"), {
      intervals: [POLL_MS],
      timeout: COMPUTE_MS,
    })
    .toBe(true);

  return scope.evaluate("globalThis.motesGoldenWorlds");
}

test("the browser build reproduces every golden world on a page and in a module worker", async ({
  page,
}) => {
  test.setTimeout(COMPUTE_MS + COMPUTE_MS);
  const result = await build({
    alias: { "@mearman/motes-wasm": join(BUILT, "browser.js") },
    bundle: true,
    entryPoints: [join(PACKAGE, "test", "browser-entry.ts")],
    format: "esm",
    platform: "browser",
    target: "es2023",
    write: false,
  });
  const bundle = result.outputFiles[0]?.text;
  if (bundle === undefined) {
    throw new Error("the bundle produced no output");
  }
  const golden: unknown = JSON.parse(await readFile(GOLDEN, "utf8"));
  const server = await serve(bundle);
  try {
    await page.goto(`${server.origin}/`);
    const workerStarted = page.waitForEvent("worker");
    await page.evaluate('new Worker("/entry.js", { type: "module" })');
    const worker = await workerStarted;
    expect(
      await published({ evaluate: async (expression) => worker.evaluate<unknown>(expression) }),
    ).toEqual(golden);
    await page.addScriptTag({ type: "module", url: "/entry.js" });
    expect(
      await published({ evaluate: async (expression) => page.evaluate<unknown>(expression) }),
    ).toEqual(golden);
  } finally {
    await server.close();
  }
});
