import { defineConfig } from "vitest/config";
import { libraryAliases } from "./library-aliases.ts";

export default defineConfig({
  // The tests import the library by the names the app uses, resolved to its sources as the build does.
  resolve: { alias: libraryAliases(import.meta.dirname) },
  test: { include: ["test/**/*.test.ts"] },
});
