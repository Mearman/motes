import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";
import { basePathFrom } from "./base-path.ts";
import { libraryAliases } from "./library-aliases.ts";

const THEME_COLOUR = "#12261f";
const BACKGROUND_COLOUR = "#f4f8f6";

/** Where the build is served from: `/` for local use, `/<repository>/` on a GitHub Pages project site. */
const BASE_PATH = basePathFrom(process.env);

export default defineConfig({
  // The app builds against the library's sources, so it never depends on a built `dist` and a change to the library shows at once.
  resolve: { alias: libraryAliases(import.meta.dirname) },
  plugins: [
    react(),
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
        theme_color: THEME_COLOUR,
        background_color: BACKGROUND_COLOUR,
      },
      workbox: {
        // The whole shell and the generated icons are precached. The manifest is added by the plugin and not globbed, because listing it twice with two revisions makes Workbox's install fail.
        globPatterns: ["**/*.{js,css,html,svg,png,ico,json,wasm}"],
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
