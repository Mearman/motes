import exadev from "@exadev/eslint-config";
import { defineConfig } from "eslint/config";
import { DETERMINISM_RULES } from "./determinism.config.ts";

export default defineConfig(
  {
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
  },
  ...exadev,
  {
    // Each package entry point (the `exports` of package.json) is a module whose only job is to re-export its surface.
    rules: {
      "exadev/barrel-policy": ["error", { entries: ["src/*/index.ts"], mode: "single" }],
    },
  },
  {
    // Model code is deterministic across engines: no clock, no unseeded randomness, and none of the Math functions or operators an engine may approximate. Use the engine's correctly rounded functions, which `@mearman/motes-wasm` exports.
    files: ["examples/typescript/**/*.ts"],
    rules: DETERMINISM_RULES,
  },
  { settings: { react: { version: "19" } } },
);
