import { defineConfig } from "vitest/config";

/** The work of a test is bounded by what it does, so this limit only guards against a hang; it is generous because the suite also runs on shared machines under load. */
const HANG_GUARD_MS = 120_000;

export default defineConfig({
  test: {
    projects: [
      { test: { name: "library", include: ["test/**/*.test.ts"], testTimeout: HANG_GUARD_MS } },
      {
        test: {
          name: "wasm",
          root: "packages/motes-wasm",
          include: ["test/**/*.test.ts"],
          testTimeout: HANG_GUARD_MS,
        },
      },
    ],
  },
});
