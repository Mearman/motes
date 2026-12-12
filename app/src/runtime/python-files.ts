import { PYODIDE_DIRECTORY } from "../offline/paths.ts";

/**
 * Where Pyodide is loaded from: an absolute address, so the Python worker's requests and the page's offline fetches name each file by the same address and share one cache entry.
 * @returns The index address, ending in `/`.
 */
export function pythonIndexUrl(): string {
  return new URL(`${import.meta.env.BASE_URL}${PYODIDE_DIRECTORY}`, globalThis.location.origin)
    .href;
}

/** A file of the Python runtime by its address, with its size in bytes. */
export interface PythonRuntimeAddress {
  readonly url: string;
  readonly bytes: number;
}

/**
 * Every file the Python worker loads, by the address it loads it from, as the build lists them.
 * @returns The files, in the build's order.
 */
export function pythonRuntimeAddresses(): readonly PythonRuntimeAddress[] {
  const index = pythonIndexUrl();

  return __MOTES_PYTHON_RUNTIME__.files.map(({ bytes, name }) => ({
    bytes,
    url: `${index}${name}`,
  }));
}

/**
 * The address of the motes wheel the Python worker installs into Pyodide.
 * @returns The wheel's address.
 */
export function pythonWheelUrl(): string {
  return `${pythonIndexUrl()}${__MOTES_PYTHON_RUNTIME__.wheel}`;
}
