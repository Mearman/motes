import { execFileSync } from "node:child_process";
import { join, resolve } from "node:path";
import { basePathFrom } from "../app/base-path.ts";
import { buildIdFrom } from "../app/build-id.ts";
import {
  buildCacheRoot,
  hasForceFlag,
  hashInputs,
  isCacheDisabled,
  isOutputCurrent,
  restoreCachedOutput,
  saveCachedOutput,
} from "./build-cache.ts";

/**
 * Memoised wrapper around `vite build` for `motes-app`. Tracks all app, library, example, WASM, and Pyodide inputs along with `BASE_PATH`, `MOTES_BUILD_ID`/`HEAD`, and `--outDir`, serving exact cache hits from `.cache/motes-build` in milliseconds (`--force` or `MOTES_NO_CACHE=1` bypasses).
 */

const root = join(import.meta.dirname, "..");
const appDir = join(root, "app");

interface ParsedArgs {
  readonly force: boolean;
  readonly outDir: string;
  readonly viteArgs: readonly string[];
}

function parseArgs(argv: readonly string[]): ParsedArgs {
  const cleaned = argv.filter((arg) => arg !== "--");
  const force = hasForceFlag(cleaned);
  let outDir = "dist";
  const viteArgs: string[] = [];

  for (let index = 0; index < cleaned.length; index++) {
    const arg = cleaned[index];
    if (arg === undefined || arg === "--force") {
      continue;
    }
    if (arg.startsWith("--outDir=")) {
      outDir = arg.slice("--outDir=".length);
      viteArgs.push(arg);
      continue;
    }
    if (arg === "--outDir") {
      const next = cleaned[index + 1];
      if (next === undefined) {
        throw new Error("--outDir requires a value");
      }
      outDir = next;
      viteArgs.push(arg, next);
      index++;
      continue;
    }
    viteArgs.push(arg);
  }

  return { force, outDir, viteArgs };
}

function computeAppKey(outDir: string, viteArgs: readonly string[]): string {
  const basePath = basePathFrom(process.env);
  const buildId = buildIdFrom(process.env);
  const nodeEnv = process.env.NODE_ENV ?? "production";

  return hashInputs(root, [
    { key: "basePath", kind: "value", value: basePath },
    { key: "buildId", kind: "value", value: buildId },
    { key: "outDir", kind: "value", value: outDir },
    { key: "nodeEnv", kind: "value", value: nodeEnv },
    { key: "viteArgs", kind: "value", value: JSON.stringify(viteArgs) },
    { kind: "file", path: "pnpm-lock.yaml" },
    { kind: "file", path: "package.json" },
    { kind: "file", path: "tsconfig.json" },
    { kind: "file", path: "scripts/build-app.ts" },
    { kind: "file", path: "scripts/build-cache.ts" },
    { kind: "file", path: "app/package.json" },
    { kind: "file", path: "app/index.html" },
    { kind: "file", path: "app/tsconfig.json" },
    { kind: "file", path: "app/base-path.ts" },
    { kind: "file", path: "app/build-id.ts" },
    { kind: "file", path: "app/library-aliases.ts" },
    { kind: "file", path: "app/offline-assets.ts" },
    { kind: "file", path: "app/pwa-assets.config.ts" },
    { kind: "file", path: "app/python-runtime.ts" },
    { kind: "file", path: "app/vite.config.ts" },
    { kind: "file", path: "packages/motes-wasm/package.json" },
    { kind: "dir", path: "app/public" },
    { kind: "dir", path: "app/src" },
    { kind: "dir", path: "src" },
    { kind: "dir", path: "examples/typescript" },
    { kind: "dir", path: "examples/python" },
    { kind: "dir", path: "packages/motes-wasm/src" },
    { kind: "dir", path: "packages/motes-wasm/pkg" },
    { include: /\.pyi$/u, kind: "dir", path: "crates/motes-py/python/motes" },
    { include: /\.whl$/u, kind: "dir", path: "crates/motes-py/dist-pyodide" },
  ]);
}

function main(): void {
  const { force, outDir, viteArgs } = parseArgs(process.argv.slice(2));
  const outputDir = resolve(appDir, outDir);
  const stateName = `app-${outDir.replaceAll(/[^a-zA-Z0-9_-]/gu, "_")}`;
  const cacheRoot = buildCacheRoot(root);
  const bypass = isCacheDisabled() || force;
  const key = computeAppKey(outDir, viteArgs);

  if (!bypass && isOutputCurrent({ cacheRoot, key, outputDir, stateName })) {
    process.stderr.write(`[build:app] ${outDir} up to date (cache hit)\n`);

    return;
  }
  if (!bypass && restoreCachedOutput({ cacheRoot, key, namespace: "app", outputDir, stateName })) {
    process.stderr.write(`[build:app] restored ${outDir} from cache\n`);

    return;
  }

  const vite = join(appDir, "node_modules", ".bin", "vite");
  execFileSync(vite, ["build", ...viteArgs], { cwd: appDir, stdio: "inherit" });
  saveCachedOutput({ cacheRoot, key, namespace: "app", outputDir, stateName });
}

main();
