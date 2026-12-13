/** The directory below the base that Blockly's media (its sprites, cursors and icons) are served from, so the block editor never reaches for Blockly's own site and works offline. */
export const BLOCKLY_MEDIA_DIRECTORY = "blockly-media/";
/** The file below the base that names the build, which the deployed-site check polls; it is never cached, so it always answers with the deployment that is live. */
export const VERSION_FILE = "version.json";
/** The prefix of the cache the service worker keeps the Python runtime in; the rest of the name is the runtime's content digest, so a new Pyodide or wheel is cached afresh instead of being shadowed by the old files of the same names, and the page deletes the caches of earlier runtimes. */
export const PYTHON_CACHE_PREFIX = "motes-python-runtime-";
/** The directory below the base that the Pyodide runtime and the motes wheel are served from. */
export const PYODIDE_DIRECTORY = "pyodide/";
/** The service worker's script below the base, which the PWA plugin registers and the app registers again when an install fails. */
export const SERVICE_WORKER_FILE = "sw.js";
