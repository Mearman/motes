import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { PYTHON_CACHE_PREFIX } from "./src/offline/paths.ts";

/** The files of Pyodide's npm package that it loads from its index URL at run time. */
const PYODIDE_FILES = [
  "pyodide-lock.json",
  "pyodide.asm.mjs",
  "pyodide.asm.wasm",
  "python_stdlib.zip",
];
/** Where `pnpm build:pyodide` puts the motes wheel built for Pyodide. */
const WHEELS = join(import.meta.dirname, "..", "crates", "motes-py", "dist-pyodide");
const WHEEL = /^motes-.+-pyemscripten_\d+_\d+_wasm32\.whl$/u;
/** The hexadecimal digits of the content digest kept in the cache name. */
const DIGEST_DIGITS = 16;

/** One file of the Python runtime: the name it is served as below `pyodide/`, where the build reads it from, and its size. */
export interface PythonRuntimeFile {
  readonly name: string;
  readonly path: string;
  readonly bytes: number;
}

/** The Python runtime as the build serves it and the service worker caches it. */
export interface PythonRuntime {
  /** The file name of the motes wheel, which the worker installs. */
  readonly wheel: string;
  /** Every file the Python worker loads, in a fixed order. */
  readonly files: readonly PythonRuntimeFile[];
  /** The name of the cache the service worker keeps these files in. */
  readonly cache: string;
}

/**
 * Finds the files the Python runtime is served from: Pyodide's runtime and the motes wheel. The build copies them, the service worker caches them, the page fetches them for offline use and the coverage check accounts for them, all from this one list.
 * @returns The runtime's files, the wheel's name and the cache name derived from their contents.
 * @throws Error when the wheel has not been built, since a build without it could not run Python models.
 */
export function pythonRuntime(): PythonRuntime {
  const pyodide = dirname(createRequire(import.meta.url).resolve("pyodide/package.json"));
  const wheels = readdirSync(WHEELS, { withFileTypes: true })
    .filter((entry) => entry.isFile() && WHEEL.test(entry.name))
    .map((entry) => entry.name);
  const [wheel] = wheels;
  if (wheel === undefined || wheels.length > 1) {
    throw new Error(
      `expected one motes wheel for Pyodide in ${WHEELS}, found ${JSON.stringify(wheels)}: run pnpm build:pyodide`,
    );
  }
  const digest = createHash("sha256");
  const files = [
    ...PYODIDE_FILES.map((name) => ({ name, path: join(pyodide, name) })),
    { name: wheel, path: join(WHEELS, wheel) },
  ].map(({ name, path }) => {
    const contents = readFileSync(path);
    digest.update(name).update(contents);

    return { bytes: contents.byteLength, name, path };
  });

  return {
    cache: `${PYTHON_CACHE_PREFIX}${digest.digest("hex").slice(0, DIGEST_DIGITS)}`,
    files,
    wheel,
  };
}
