import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildCacheRoot,
  hasForceFlag,
  hashInputs,
  isCacheDisabled,
  isOutputCurrent,
  restoreCachedOutput,
  saveCachedOutput,
} from "../scripts/build-cache.ts";
import { budgetFor } from "./support/test-budget.ts";

const MAX_PRUNE_KEEP = 2;
const KEY_GENERATIONS = 3;
/** What saving one generation of the cache and stamping its age costs on an idle host in milliseconds, taken as the slowest of repeated runs there. */
const MS_PER_GENERATION = 8;
const MTIME_STEP_MS = 1000;

const createdDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  createdDirs.push(dir);

  return dir;
}

afterEach(() => {
  while (createdDirs.length > 0) {
    const dir = createdDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { force: true, recursive: true });
    }
  }
});

describe("build cache helpers", () => {
  it("hashes values, files, and directories deterministically and detects additions or edits", () => {
    const root = makeTempDir("motes-cache-hash-");
    mkdirSync(join(root, "src", "sub"), { recursive: true });
    writeFileSync(join(root, "config.txt"), "v1\n");
    writeFileSync(join(root, "src", "a.ts"), "export const a = 1;\n");
    writeFileSync(join(root, "src", "sub", "b.ts"), "export const b = 2;\n");

    const baseInputs = [
      { key: "target", kind: "value", value: "wasm" },
      { kind: "file", path: "config.txt" },
      { kind: "dir", path: "src" },
    ] as const;

    const first = hashInputs(root, baseInputs);
    expect(hashInputs(root, baseInputs)).toBe(first);

    const changedValue = hashInputs(root, [
      { key: "target", kind: "value", value: "native" },
      { kind: "file", path: "config.txt" },
      { kind: "dir", path: "src" },
    ]);
    expect(changedValue).not.toBe(first);

    writeFileSync(join(root, "src", "sub", "b.ts"), "export const b = 3;\n");
    const changedFile = hashInputs(root, baseInputs);
    expect(changedFile).not.toBe(first);

    writeFileSync(join(root, "src", "c.ts"), "export const c = 4;\n");
    expect(hashInputs(root, baseInputs)).not.toBe(changedFile);

    rmSync(join(root, "src", "c.ts"));
    expect(hashInputs(root, baseInputs)).toBe(changedFile);

    const missingOptional = hashInputs(root, [{ kind: "file", optional: true, path: "none.txt" }]);
    expect(missingOptional).toHaveLength(first.length);
  });

  it("saves outputs, detects current outputs without mutating mtimes, and restores tampered outputs", () => {
    const root = makeTempDir("motes-cache-roundtrip-");
    const cacheRoot = join(root, ".cache", "motes-build");
    const outputDir = join(root, "pkg");
    mkdirSync(join(outputDir, "nested"), { recursive: true });
    const mainFile = join(outputDir, "index.js");
    const nestedFile = join(outputDir, "nested", "data.bin");
    writeFileSync(mainFile, "console.log('ok');\n");
    writeFileSync(nestedFile, Buffer.from([1, MAX_PRUNE_KEEP, KEY_GENERATIONS]));

    const key = "abc123";
    saveCachedOutput({
      cacheRoot,
      key,
      namespace: "pkg",
      outputDir,
      stateName: "pkg",
    });

    const mtimeBefore = statSync(mainFile).mtimeMs;
    expect(isOutputCurrent({ cacheRoot, key, outputDir, stateName: "pkg" })).toBe(true);
    expect(statSync(mainFile).mtimeMs).toBe(mtimeBefore);

    // State lives only in cacheRoot/state, never inside outputDir.
    expect(readdirSync(outputDir).sort()).toEqual(["index.js", "nested"]);

    // Tampering with file contents invalidates isOutputCurrent even if size matches.
    writeFileSync(mainFile, "console.log('xx');\n");
    expect(isOutputCurrent({ cacheRoot, key, outputDir, stateName: "pkg" })).toBe(false);

    // Deleting outputDir and restoring brings exact contents back and marks state current.
    rmSync(outputDir, { force: true, recursive: true });
    expect(
      restoreCachedOutput({ cacheRoot, key, namespace: "pkg", outputDir, stateName: "pkg" }),
    ).toBe(true);
    expect(readFileSync(mainFile, "utf8")).toBe("console.log('ok');\n");
    expect([...readFileSync(nestedFile)]).toEqual([1, MAX_PRUNE_KEEP, KEY_GENERATIONS]);
    expect(isOutputCurrent({ cacheRoot, key, outputDir, stateName: "pkg" })).toBe(true);

    // Tampered cache files fail verification cleanly instead of restoring bad output.
    writeFileSync(join(cacheRoot, "pkg", key, "files", "index.js"), "corrupted");
    expect(
      restoreCachedOutput({ cacheRoot, key, namespace: "pkg", outputDir, stateName: "pkg" }),
    ).toBe(false);
  });

  it(
    "prunes oldest cache entries beyond maxEntries and honours bypass and override flags",
    { timeout: budgetFor(KEY_GENERATIONS, MS_PER_GENERATION) },
    () => {
      const root = makeTempDir("motes-cache-prune-");
      const cacheRoot = join(root, ".cache", "motes-build");
      const outputDir = join(root, "dist");
      mkdirSync(outputDir, { recursive: true });

      const baseTime = Date.now() - KEY_GENERATIONS * MTIME_STEP_MS;
      for (let index = 0; index < KEY_GENERATIONS; index++) {
        const key = `key-${String(index)}`;
        writeFileSync(join(outputDir, "bundle.txt"), key);
        saveCachedOutput({
          cacheRoot,
          key,
          maxEntries: MAX_PRUNE_KEEP,
          namespace: "app",
          outputDir,
          stateName: "app",
        });
        const manifestPath = join(cacheRoot, "app", key, "manifest.json");
        const stamp = new Date(baseTime + index * MTIME_STEP_MS);
        utimesSync(manifestPath, stamp, stamp);
      }

      // Re-saving key-2 prunes key-0 when maxEntries is 2.
      saveCachedOutput({
        cacheRoot,
        key: "key-final",
        maxEntries: MAX_PRUNE_KEEP,
        namespace: "app",
        outputDir,
        stateName: "app",
      });

      const kept = readdirSync(join(cacheRoot, "app"));
      expect(kept).toHaveLength(MAX_PRUNE_KEEP);
      expect(existsSync(join(cacheRoot, "app", "key-final"))).toBe(true);
      expect(existsSync(join(cacheRoot, "app", "key-0"))).toBe(false);

      expect(isCacheDisabled({ MOTES_NO_CACHE: "1" })).toBe(true);
      expect(isCacheDisabled({ MOTES_NO_CACHE: "true" })).toBe(true);
      expect(isCacheDisabled({ MOTES_NO_CACHE: "0" })).toBe(false);
      expect(isCacheDisabled({})).toBe(false);
      expect(hasForceFlag(["--force"])).toBe(true);
      expect(hasForceFlag(["--other"])).toBe(false);
      expect(buildCacheRoot(root, {})).toBe(join(root, ".cache", "motes-build"));
      expect(buildCacheRoot(root, { MOTES_BUILD_CACHE_DIR: "custom-cache" })).toBe(
        join(root, "custom-cache"),
      );
    },
  );
});
