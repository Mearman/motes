import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { vanillaExtractPlugin } from "@vanilla-extract/vite-plugin";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import type { Plugin } from "vite";
import { VitePWA } from "vite-plugin-pwa";
import { basePathFrom } from "./base-path.ts";
import { buildIdFrom } from "./build-id.ts";
import { libraryAliases } from "./library-aliases.ts";
import { NO_ADDRESS, precacheGlobs } from "./offline-assets.ts";
import { manifestIcons } from "./pwa-assets.config.ts";
import { pythonRuntime } from "./python-runtime.ts";
import { BLOCKLY_MEDIA_DIRECTORY, PYODIDE_DIRECTORY, VERSION_FILE } from "./src/offline/paths.ts";
import { colorSchemeScript } from "./src/theme/color-scheme.ts";
import { BROWSER_CHROME } from "./src/theme/palette.ts";

/** Where the build is served from: `/` for local use, `/<repository>/` on a GitHub Pages project site. */
const BASE_PATH = basePathFrom(process.env);
const BYTES_PER_MEBIBYTE = 1_048_576;
/** The largest file the service worker precaches. The editor's chunks hold the TypeScript compiler its palette checks with and the TypeScript library declarations, a few mebibytes each, and the editor must work offline. */
const PRECACHE_LIMIT_MEBIBYTES = 8;
/** The build's id: the page shows it and `version.json` carries it. */
const BUILD_ID = buildIdFrom(process.env);
/** The Python runtime the build serves, caches and fetches for offline use. */
const PYTHON = pythonRuntime();
/** Blockly's media directory in its package. Only its images and cursors are served: the editor turns Blockly's sounds off, so the audio is never requested. */
const BLOCKLY_MEDIA = join(dirname(createRequire(import.meta.url).resolve("blockly")), "media");
const AUDIO = /\.(?:mp3|ogg|wav)$/u;

/**
 * Serves Pyodide and the motes wheel under `pyodide/`, with their own names, which Pyodide's loader and its wheel installer read: copied into the build and served from their packages by the development server. The page and the worker read the runtime's files, sizes, wheel and cache name from `__MOTES_PYTHON_RUNTIME__`.
 * @returns The plugin.
 */
function pythonRuntimePlugin(): Plugin {
  const files = new Map(PYTHON.files.map((file) => [file.name, file.path]));

  return {
    config: () => ({
      define: {
        __MOTES_PYTHON_RUNTIME__: JSON.stringify({
          cache: PYTHON.cache,
          files: PYTHON.files.map(({ bytes, name }) => ({ bytes, name })),
          wheel: PYTHON.wheel,
        }),
      },
      optimizeDeps: { exclude: ["pyodide"] },
    }),
    configureServer: (server) => {
      server.middlewares.use((request, response, next) => {
        const prefix = `${BASE_PATH}${PYODIDE_DIRECTORY}`;
        const path =
          request.url?.startsWith(prefix) === true
            ? files.get(request.url.slice(prefix.length))
            : undefined;
        if (path === undefined) {
          next();

          return;
        }
        response.end(readFileSync(path));
      });
    },
    generateBundle() {
      for (const [name, path] of files) {
        this.emitFile({
          fileName: `${PYODIDE_DIRECTORY}${name}`,
          source: readFileSync(path),
          type: "asset",
        });
      }
    },
    name: "motes-python-runtime",
  };
}

/**
 * Serves Blockly's images and cursors from the app's own origin under `blockly-media/`, where the block editor's `media` option points, so the editor needs no other site and is precached with the rest of the shell.
 * @returns The plugin.
 */
function blocklyMedia(): Plugin {
  return {
    generateBundle() {
      for (const name of readdirSync(BLOCKLY_MEDIA).filter((file) => !AUDIO.test(file))) {
        this.emitFile({
          fileName: `${BLOCKLY_MEDIA_DIRECTORY}${name}`,
          source: readFileSync(join(BLOCKLY_MEDIA, name)),
          type: "asset",
        });
      }
    },
    name: "motes-blockly-media",
  };
}

/**
 * Names the build: `__MOTES_BUILD_ID__` for the page, a `motes-build` meta tag in the HTML, and `version.json`, which the deployed-site check polls until the deployment it verifies is live.
 * @returns The plugin.
 */
function buildId(): Plugin {
  return {
    config: () => ({ define: { __MOTES_BUILD_ID__: JSON.stringify(BUILD_ID) } }),
    generateBundle() {
      this.emitFile({
        fileName: VERSION_FILE,
        source: `${JSON.stringify({ build: BUILD_ID })}\n`,
        type: "asset",
      });
    },
    name: "motes-build-id",
    transformIndexHtml: () => [
      { attrs: { content: BUILD_ID, name: "motes-build" }, injectTo: "head" as const, tag: "meta" },
    ],
  };
}

/**
 * Writes what the page needs before its first paint into the HTML: the browser chrome colour of each scheme and the script that sets the stored colour scheme, both taken from the theme's modules so they never drift from it.
 * @returns The plugin.
 */
function colourScheme(): Plugin {
  return {
    name: "motes-colour-scheme",
    transformIndexHtml: () => [
      ...(["light", "dark"] as const).map((scheme) => ({
        attrs: {
          content: BROWSER_CHROME[scheme],
          media: `(prefers-color-scheme: ${scheme})`,
          name: "theme-color",
        },
        injectTo: "head" as const,
        tag: "meta",
      })),
      { children: colorSchemeScript(), injectTo: "head" as const, tag: "script" },
    ],
  };
}

export default defineConfig({
  // The app builds against the library's sources, so it never depends on a built `dist` and a change to the library shows at once.
  resolve: { alias: libraryAliases(import.meta.dirname) },
  // The engine's WebAssembly file is served from beside the package's browser entry, which the dependency optimiser would move away from it.
  optimizeDeps: { exclude: ["@mearman/motes-wasm"] },
  plugins: [
    react(),
    vanillaExtractPlugin(),
    colourScheme(),
    pythonRuntimePlugin(),
    blocklyMedia(),
    buildId(),
    VitePWA({
      // A new service worker waits until the page tells it to take over, so an update never interrupts a running simulation.
      registerType: "prompt",
      pwaAssets: { config: true },
      manifest: {
        name: "motes",
        short_name: "motes",
        description: "Agent-based modelling with blocks or TypeScript, offline.",
        lang: "en-GB",
        display: "standalone",
        orientation: "any",
        id: BASE_PATH,
        start_url: BASE_PATH,
        scope: BASE_PATH,
        theme_color: BROWSER_CHROME.dark,
        background_color: BROWSER_CHROME.dark,
        icons: await manifestIcons(),
      },
      workbox: {
        // Every file the build writes is precached except the Python runtime, which is cached at run time, and the files `offline-assets.ts` leaves out.
        ...precacheGlobs(PYODIDE_DIRECTORY),
        dontCacheBustURLsMatching: NO_ADDRESS,
        maximumFileSizeToCacheInBytes: PRECACHE_LIMIT_MEBIBYTES * BYTES_PER_MEBIBYTE,
        runtimeCaching: [
          {
            // Pyodide and the motes wheel are over Workbox's precache size limit and a visitor on a metered connection may not want them, so they are stored here as they are first fetched: by the page in the background once the shell is cached (see `src/offline/`), or by the Python worker. The service worker is this cache's only writer.
            handler: "CacheFirst",
            options: {
              cacheName: PYTHON.cache,
              // Each file is stored under its address and looked up with a query added, which the match ignores, for the reason `NO_ADDRESS` gives. Workbox writes the function into the service worker as it is, so it uses no name from outside it.
              matchOptions: { ignoreSearch: true },
              plugins: [
                {
                  cacheKeyWillBeUsed: async ({ mode, request }) =>
                    Promise.resolve(mode === "read" ? `${request.url}?cached` : request),
                },
              ],
            },
            // A regular expression, which Workbox writes into the service worker as it is; a function would lose the names it closes over.
            urlPattern: new RegExp(
              `${BASE_PATH}${PYODIDE_DIRECTORY}`.replaceAll(/[$()*+.?[\\\]^{|}]/gu, "\\$&"),
              "u",
            ),
          },
        ],
        // The first service worker takes control of the page that installed it, so that page's fetches of the Python runtime go through it and are stored in its cache; a later worker activates only when the user takes the update, so claiming then interrupts nothing.
        clientsClaim: true,
        // The Workbox runtime is written into the service worker itself, so the worker never imports a second script it would have to fetch again when the browser restarts it.
        inlineWorkboxRuntime: true,
        navigateFallback: "index.html",
        cleanupOutdatedCaches: true,
      },
    }),
  ],
  worker: { format: "es" },
  // Absolute, so a deep link below the base still resolves its assets; the service worker's scope follows it.
  base: BASE_PATH,
  build: { target: "es2023" },
});
