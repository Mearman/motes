import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { vanillaExtractPlugin } from "@vanilla-extract/vite-plugin";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import type { Plugin } from "vite";
import { VitePWA } from "vite-plugin-pwa";
import { basePathFrom } from "./base-path.ts";
import { libraryAliases } from "./library-aliases.ts";
import { colorSchemeScript } from "./src/theme/color-scheme.ts";
import { BROWSER_CHROME } from "./src/theme/palette.ts";

/** Where the build is served from: `/` for local use, `/<repository>/` on a GitHub Pages project site. */
const BASE_PATH = basePathFrom(process.env);
/** The directory the Pyodide runtime and the motes wheel are served from, below the base. */
const PYODIDE_DIRECTORY = "pyodide/";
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
const BYTES_PER_MEBIBYTE = 1_048_576;
/** The largest file the service worker precaches. The editor's chunks hold the TypeScript compiler its palette checks with and the TypeScript library declarations, a few mebibytes each, and the editor must work offline. */
const PRECACHE_LIMIT_MEBIBYTES = 8;

/**
 * The files the Python runtime is served from, by the name they are served as: Pyodide's runtime and the motes wheel.
 * @returns Each served name and the path it is read from.
 * @throws Error when the wheel has not been built, since a build without it could not run Python models.
 */
function pythonRuntimeFiles(): ReadonlyMap<string, string> {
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

  return new Map([
    ...PYODIDE_FILES.map((name) => [name, join(pyodide, name)] as const),
    [wheel, join(WHEELS, wheel)],
  ]);
}

/**
 * Serves Pyodide and the motes wheel under `pyodide/`, with their own names, which Pyodide's loader and its wheel installer read: copied into the build, served from their packages by the development server, and the wheel's name given to the worker as `__MOTES_PYODIDE_WHEEL__`.
 * @returns The plugin.
 */
function pythonRuntime(): Plugin {
  const files = pythonRuntimeFiles();
  const wheel = [...files.keys()].find((name) => WHEEL.test(name));

  return {
    config: () => ({
      define: { __MOTES_PYODIDE_WHEEL__: JSON.stringify(wheel) },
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
    pythonRuntime(),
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
      },
      workbox: {
        // The whole shell and the generated icons are precached. The manifest is added by the plugin and not globbed, because listing it twice with two revisions makes Workbox's install fail.
        globPatterns: ["**/*.{js,css,html,svg,png,ico,json,wasm}"],
        // Pyodide and the motes wheel are over Workbox's precache size limit and only a page that runs Python needs them, so they are cached on first use instead and served from the cache afterwards, offline included.
        globIgnores: [`${PYODIDE_DIRECTORY}**`],
        maximumFileSizeToCacheInBytes: PRECACHE_LIMIT_MEBIBYTES * BYTES_PER_MEBIBYTE,
        runtimeCaching: [
          {
            handler: "CacheFirst",
            options: { cacheName: "motes-python-runtime" },
            // A regular expression, which Workbox writes into the service worker as it is; a function would lose the names it closes over.
            urlPattern: new RegExp(
              `${BASE_PATH}${PYODIDE_DIRECTORY}`.replaceAll(/[$()*+.?[\\\]^{|}]/gu, "\\$&"),
              "u",
            ),
          },
        ],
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
