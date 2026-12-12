/** The build's id, injected by the build: the commit it was built from, or the id it was given with `MOTES_BUILD_ID`. */
declare const __MOTES_BUILD_ID__: string;

/** The Python runtime the build serves below `pyodide/`, injected by the build from the files it copies: each file's name and size, the motes wheel's name, and the cache the service worker keeps them in. */
declare const __MOTES_PYTHON_RUNTIME__: {
  readonly cache: string;
  readonly files: readonly { readonly name: string; readonly bytes: number }[];
  readonly wheel: string;
};
