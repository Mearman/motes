import { join } from "node:path";
import { vanillaExtractPlugin } from "@vanilla-extract/vite-plugin";
import { defineConfig } from "vitest/config";
import { libraryAliases } from "./library-aliases.ts";

/** The checks of the built app, which read `dist` and so run after `pnpm --filter motes-app build`. */
const BUILD_TESTS = "test/**/*.integration.test.ts";

export default defineConfig({
  // Components style themselves with vanilla-extract, whose `*.css.ts` files only the plugin can evaluate.
  plugins: [vanillaExtractPlugin()],
  // The tests import the library by the names the app uses, resolved to its sources as the build does.
  resolve: {
    alias: [
      ...libraryAliases(import.meta.dirname),
      // The service worker's registration is a module the PWA plugin makes at build time; the tests that draw the update notice stand a stub of it in.
      {
        find: "virtual:pwa-register/react",
        replacement: join(import.meta.dirname, "test", "support", "pwa-register.ts"),
      },
    ],
  },
  test: {
    // The engine reads its WebAssembly from the file beside it. Node loads it untouched, since for a test in a document Vite would rewrite that address to one on a web server.
    server: { deps: { external: [/packages\/motes-wasm\/pkg\//u] } },
    projects: [
      {
        extends: true,
        test: { exclude: [BUILD_TESTS], include: ["test/**/*.test.ts"], name: "unit" },
      },
      { extends: true, test: { include: [BUILD_TESTS], name: "integration" } },
    ],
  },
});
