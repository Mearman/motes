import { defineConfig } from "@playwright/test";
import base from "./playwright.config.ts";

/**
 * The WebAssembly package's browser digest checks alone (`e2e/wasm.e2e.spec.ts`), with no app to build or serve: the spec bundles the package's browser build and serves it from its own local origin. It is what runs on the macOS and Windows runners, where the package is the artifact the wasm job built and no part of the app exists. Everything else, the engines' launch options, the limits and the report the skipped-test check reads, is the one configuration's.
 */
export default defineConfig({
  ...base,
  testMatch: "wasm.e2e.spec.ts",
  webServer: undefined,
});
