import exadev from "@exadev/eslint-config";
import { defineConfig } from "eslint/config";
import { APPROXIMATED_MATH_MEMBERS } from "./determinism.config.ts";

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
    rules: {
      "no-restricted-properties": [
        "error",
        { message: "determinism: draw from a seeded Rng.", object: "Math", property: "random" },
        {
          message: "determinism: state never depends on the clock.",
          object: "Date",
          property: "now",
        },
        ...APPROXIMATED_MATH_MEMBERS.map((property) => ({
          message:
            "determinism: engines may approximate this, use the engine's functions from @mearman/motes-wasm.",
          object: "Math",
          property,
        })),
      ],
      "no-restricted-syntax": [
        "error",
        {
          message: "determinism: state never depends on the clock.",
          selector: "NewExpression[callee.name='Date']",
        },
        {
          message:
            "determinism: engines may approximate **, use powInt or pow from @mearman/motes-wasm.",
          selector: "BinaryExpression[operator='**']",
        },
        {
          message:
            "determinism: engines may approximate **=, use powInt or pow from @mearman/motes-wasm.",
          selector: "AssignmentExpression[operator='**=']",
        },
      ],
    },
  },
  { settings: { react: { version: "19" } } },
);
