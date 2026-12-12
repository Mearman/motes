import { vanillaExtractPlugin } from "@vanilla-extract/vite-plugin";
import { defineConfig } from "vitest/config";
import { libraryAliases } from "./library-aliases.ts";

export default defineConfig({
  // Components style themselves with vanilla-extract, whose `*.css.ts` files only the plugin can evaluate.
  plugins: [vanillaExtractPlugin()],
  // The tests import the library by the names the app uses, resolved to its sources as the build does.
  resolve: { alias: libraryAliases(import.meta.dirname) },
  test: { include: ["test/**/*.test.ts"] },
});
