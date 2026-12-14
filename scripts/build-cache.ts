import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";

/** Default maximum cached snapshots kept per build namespace before oldest entries are pruned. */
export const DEFAULT_MAX_CACHE_ENTRIES = 4;

/** Directory names skipped while recursively walking source directories for cache keys. */
const SKIPPED_DIRS = new Set([".cache", ".git", ".venv", "__pycache__", "node_modules", "target"]);

let stagingCounter = 0;

/**
 * One input included in a deterministic build cache key.
 */
export type CacheInput =
  | { readonly kind: "value"; readonly key: string; readonly value: string }
  | { readonly kind: "file"; readonly path: string; readonly optional?: boolean | undefined }
  | {
      readonly kind: "dir";
      readonly path: string;
      readonly include?: Readonly<RegExp> | undefined;
      readonly exclude?: Readonly<RegExp> | undefined;
      readonly optional?: boolean | undefined;
    };

/** Metadata recorded for a single output file in state and cache manifests. */
interface FileRecord {
  readonly path: string;
  readonly size: number;
  readonly mtimeMs: number;
  readonly sha256: string;
}

/** Manifest stored beside cached files and in `<cacheRoot>/state/<stateName>.json`. */
interface CacheManifest {
  readonly key: string;
  readonly files: readonly FileRecord[];
}

/** Options for checking whether an on-disk output directory matches a cache key. */
export interface OutputCurrentOptions {
  readonly cacheRoot: string;
  readonly stateName: string;
  readonly outputDir: string;
  readonly key: string;
}

/** Options for restoring an output directory from cache. */
export interface RestoreCacheOptions {
  readonly cacheRoot: string;
  readonly namespace: string;
  readonly stateName: string;
  readonly outputDir: string;
  readonly key: string;
}

/** Options for saving an output directory to cache and updating live state. */
export interface SaveCacheOptions {
  readonly cacheRoot: string;
  readonly namespace: string;
  readonly stateName: string;
  readonly outputDir: string;
  readonly key: string;
  readonly maxEntries?: number | undefined;
}

/**
 * Resolves the build cache directory, preferring `MOTES_BUILD_CACHE_DIR` when non-empty.
 * @param root - Repository root directory.
 * @param environment - Process environment variables.
 * @returns Absolute path to the build cache root.
 */
export function buildCacheRoot(
  root: string,
  environment: Readonly<Record<string, string | undefined>> = process.env,
): string {
  const override = environment.MOTES_BUILD_CACHE_DIR;
  if (override !== undefined && override !== "") {
    return resolve(root, override);
  }

  return join(root, ".cache", "motes-build");
}

/**
 * Whether build caching is bypassed via `MOTES_NO_CACHE=1` or `MOTES_NO_CACHE=true`.
 * @param environment - Process environment variables.
 * @returns `true` when caching should be skipped.
 */
export function isCacheDisabled(
  environment: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  const flag = environment.MOTES_NO_CACHE;

  return flag === "1" || flag === "true";
}

/**
 * Whether CLI arguments request a forced cold rebuild via `--force`.
 * @param argv - Argument vector.
 * @returns `true` when `--force` is present.
 */
export function hasForceFlag(argv: readonly string[] = process.argv.slice(2)): boolean {
  return argv.includes("--force");
}

function compareCodeUnits(left: string, right: string): number {
  if (left < right) {
    return -1;
  }

  return left > right ? 1 : 0;
}

function sha256Bytes(bytes: Readonly<Buffer>): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function sha256File(filePath: string): string {
  return sha256Bytes(readFileSync(filePath));
}

interface WalkOptions {
  readonly baseDir: string;
  readonly currentDir: string;
  readonly prefix: string;
  readonly skipIgnored: boolean;
  readonly out: string[];
}

function walkRelativePaths(options: WalkOptions): void {
  const entries = readdirSync(options.currentDir, { withFileTypes: true }).sort((left, right) =>
    compareCodeUnits(left.name, right.name),
  );
  for (const entry of entries) {
    if (options.skipIgnored && entry.isDirectory() && SKIPPED_DIRS.has(entry.name)) {
      continue;
    }
    const rel = options.prefix === "" ? entry.name : `${options.prefix}/${entry.name}`;
    const fullPath = join(options.currentDir, entry.name);
    if (entry.isDirectory()) {
      walkRelativePaths({ ...options, currentDir: fullPath, prefix: rel });
    } else if (entry.isFile()) {
      options.out.push(rel);
    }
  }
}

function listFilesSorted(dir: string, skipIgnored: boolean): string[] {
  const out: string[] = [];
  walkRelativePaths({ baseDir: dir, currentDir: dir, prefix: "", skipIgnored, out });
  out.sort(compareCodeUnits);

  return out;
}

function hashDirectoryInput(
  digest: ReturnType<typeof createHash>,
  root: string,
  input: Extract<CacheInput, { readonly kind: "dir" }>,
): void {
  const dirPath = resolve(root, input.path);
  if (!existsSync(dirPath)) {
    if (input.optional === true) {
      digest.update(`D\0${input.path}\0<missing>\0`);

      return;
    }
    throw new Error(`missing required cache input directory: ${dirPath}`);
  }
  const files = listFilesSorted(dirPath, true);
  digest.update(`D\0${input.path}\0`);
  for (const rel of files) {
    if (input.include !== undefined && !input.include.test(rel)) {
      continue;
    }
    if (input.exclude?.test(rel) === true) {
      continue;
    }
    const contents = readFileSync(join(dirPath, rel));
    digest
      .update(`E\0${rel}\0${String(contents.byteLength)}\0`)
      .update(contents)
      .update("\0");
  }
  digest.update("DE\0");
}

/**
 * Computes a deterministic SHA-256 hex digest over values, files, and directories.
 * @param root - Base directory for relative input paths.
 * @param inputs - Ordered cache inputs.
 * @returns Hexadecimal SHA-256 digest.
 */
export function hashInputs(root: string, inputs: readonly CacheInput[]): string {
  const digest = createHash("sha256");
  for (const input of inputs) {
    if (input.kind === "value") {
      digest.update(`V\0${input.key}\0${input.value}\0`);
    } else if (input.kind === "file") {
      const filePath = resolve(root, input.path);
      if (!existsSync(filePath)) {
        if (input.optional === true) {
          digest.update(`F\0${input.path}\0<missing>\0`);
          continue;
        }
        throw new Error(`missing required cache input file: ${filePath}`);
      }
      const contents = readFileSync(filePath);
      digest
        .update(`F\0${input.path}\0${String(contents.byteLength)}\0`)
        .update(contents)
        .update("\0");
    } else {
      hashDirectoryInput(digest, root, input);
    }
  }

  return digest.digest("hex");
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isValidRelativePath(rel: string): boolean {
  return rel !== "" && !rel.startsWith("/") && !rel.split("/").includes("..");
}

function readManifest(manifestPath: string): CacheManifest | undefined {
  if (!existsSync(manifestPath)) {
    return undefined;
  }
  try {
    const parsed: unknown = JSON.parse(readFileSync(manifestPath, "utf8"));
    if (!isRecord(parsed) || typeof parsed.key !== "string" || !Array.isArray(parsed.files)) {
      return undefined;
    }
    const files: FileRecord[] = [];
    for (const item of parsed.files) {
      if (
        !isRecord(item) ||
        typeof item.path !== "string" ||
        !isValidRelativePath(item.path) ||
        typeof item.size !== "number" ||
        typeof item.mtimeMs !== "number" ||
        typeof item.sha256 !== "string"
      ) {
        return undefined;
      }
      files.push({
        mtimeMs: item.mtimeMs,
        path: item.path,
        sha256: item.sha256,
        size: item.size,
      });
    }

    return { files, key: parsed.key };
  } catch {
    return undefined;
  }
}

function writeManifest(manifestPath: string, manifest: CacheManifest): void {
  mkdirSync(dirname(manifestPath), { recursive: true });
  const tempPath = `${manifestPath}.tmp-${String(process.pid)}-${String(++stagingCounter)}`;
  writeFileSync(tempPath, `${JSON.stringify(manifest)}\n`);
  renameSync(tempPath, manifestPath);
}

function stateFilePath(cacheRoot: string, stateName: string): string {
  return join(cacheRoot, "state", `${stateName}.json`);
}

/**
 * Checks whether an output directory currently holds the exact files produced for `key`.
 * Never writes state files inside `outputDir`.
 * @param options - Cache state lookup parameters.
 * @returns `true` if `outputDir` matches the saved state manifest.
 */
export function isOutputCurrent(options: OutputCurrentOptions): boolean {
  if (!existsSync(options.outputDir)) {
    return false;
  }
  const state = readManifest(stateFilePath(options.cacheRoot, options.stateName));
  if (state?.key !== options.key) {
    return false;
  }
  const actualPaths = listFilesSorted(options.outputDir, false);
  if (actualPaths.length !== state.files.length) {
    return false;
  }
  for (const [index, expected] of state.files.entries()) {
    const actualPath = actualPaths[index];
    if (actualPath !== expected.path) {
      return false;
    }
    const fullPath = join(options.outputDir, actualPath);
    const stat = statSync(fullPath);
    if (stat.size !== expected.size) {
      return false;
    }
    if (stat.mtimeMs !== expected.mtimeMs && sha256File(fullPath) !== expected.sha256) {
      return false;
    }
  }

  return true;
}

function copyTree(sourceDir: string, destinationDir: string, files: readonly string[]): void {
  mkdirSync(destinationDir, { recursive: true });
  for (const rel of files) {
    const target = join(destinationDir, rel);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(join(sourceDir, rel), target);
  }
}

function collectManifestFiles(outputDir: string): FileRecord[] {
  const paths = listFilesSorted(outputDir, false);

  return paths.map((rel) => {
    const fullPath = join(outputDir, rel);
    const stat = statSync(fullPath);

    return {
      mtimeMs: stat.mtimeMs,
      path: rel,
      sha256: sha256File(fullPath),
      size: stat.size,
    };
  });
}

/**
 * Restores a previously cached output directory for `key` if all cached files match their SHA-256 digests.
 * @param options - Cache restore parameters.
 * @returns `true` when the cache entry was verified and restored to `outputDir`.
 */
export function restoreCachedOutput(options: RestoreCacheOptions): boolean {
  const entryDir = join(options.cacheRoot, options.namespace, options.key);
  const manifestPath = join(entryDir, "manifest.json");
  const filesRoot = join(entryDir, "files");
  const manifest = readManifest(manifestPath);
  if (manifest?.key !== options.key || !existsSync(filesRoot)) {
    return false;
  }
  const cachedPaths = listFilesSorted(filesRoot, false);
  if (cachedPaths.length !== manifest.files.length) {
    return false;
  }
  for (const [index, record] of manifest.files.entries()) {
    const cachedRel = cachedPaths[index];
    if (cachedRel !== record.path) {
      return false;
    }
    const cachedFile = join(filesRoot, cachedRel);
    const stat = statSync(cachedFile);
    if (stat.size !== record.size || sha256File(cachedFile) !== record.sha256) {
      return false;
    }
  }

  mkdirSync(dirname(options.outputDir), { recursive: true });
  const staging = `${options.outputDir}.restore-${String(process.pid)}-${String(++stagingCounter)}`;
  rmSync(staging, { force: true, recursive: true });
  try {
    copyTree(filesRoot, staging, cachedPaths);
    rmSync(options.outputDir, { force: true, recursive: true });
    renameSync(staging, options.outputDir);
  } catch (error) {
    rmSync(staging, { force: true, recursive: true });
    throw error;
  }

  const now = new Date();
  try {
    utimesSync(manifestPath, now, now);
  } catch {
    // Non-fatal if timestamp touch fails; manifest contents remain intact.
  }

  const refreshed = manifest.files.map((record) => {
    const stat = statSync(join(options.outputDir, record.path));

    return { ...record, mtimeMs: stat.mtimeMs };
  });
  writeManifest(stateFilePath(options.cacheRoot, options.stateName), {
    files: refreshed,
    key: options.key,
  });

  return true;
}

function pruneNamespace(namespaceDir: string, maxEntries: number): void {
  if (!existsSync(namespaceDir) || maxEntries < 1) {
    return;
  }
  const entries = readdirSync(namespaceDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith(".tmp-"))
    .map((entry) => {
      const entryDir = join(namespaceDir, entry.name);
      const manifestPath = join(entryDir, "manifest.json");
      const mtimeMs = existsSync(manifestPath)
        ? statSync(manifestPath).mtimeMs
        : statSync(entryDir).mtimeMs;

      return { entryDir, mtimeMs };
    })
    .sort((left, right) => right.mtimeMs - left.mtimeMs);

  for (const stale of entries.slice(maxEntries)) {
    rmSync(stale.entryDir, { force: true, recursive: true });
  }
}

/**
 * Saves an output directory into the content-addressed cache and records live state for fast no-op hits.
 * @param options - Cache save parameters.
 */
export function saveCachedOutput(options: SaveCacheOptions): void {
  if (!existsSync(options.outputDir)) {
    throw new Error(`cannot cache missing output directory: ${options.outputDir}`);
  }
  const files = collectManifestFiles(options.outputDir);
  const namespaceDir = join(options.cacheRoot, options.namespace);
  mkdirSync(namespaceDir, { recursive: true });

  const entryDir = join(namespaceDir, options.key);
  const staging = join(
    namespaceDir,
    `.tmp-${options.key}-${String(process.pid)}-${String(++stagingCounter)}`,
  );
  rmSync(staging, { force: true, recursive: true });
  try {
    copyTree(
      options.outputDir,
      join(staging, "files"),
      files.map((record) => record.path),
    );
    writeManifest(join(staging, "manifest.json"), { files, key: options.key });
    rmSync(entryDir, { force: true, recursive: true });
    renameSync(staging, entryDir);
  } catch (error) {
    rmSync(staging, { force: true, recursive: true });
    throw error;
  }

  writeManifest(stateFilePath(options.cacheRoot, options.stateName), {
    files,
    key: options.key,
  });
  pruneNamespace(namespaceDir, options.maxEntries ?? DEFAULT_MAX_CACHE_ENTRIES);
}
