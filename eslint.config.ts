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
    // The core is deterministic across engines: no clock, no unseeded randomness, and none of the Math functions or operators an engine may approximate. Use the functions of src/core/math.ts.
    files: ["src/core/**/*.ts", "src/search/**/*.ts", "src/models/**/*.ts"],
    ignores: ["src/core/math.ts"],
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
          message: "determinism: engines may approximate this, use src/core/math.ts.",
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
            "determinism: engines may approximate **, use powInt or pow from src/core/math.ts.",
          selector: "BinaryExpression[operator='**']",
        },
        {
          message:
            "determinism: engines may approximate **=, use powInt or pow from src/core/math.ts.",
          selector: "AssignmentExpression[operator='**=']",
        },
      ],
    },
  },
  {
    // Tests, fixtures and cross-engine checks hold hand-checked arguments, structures, tolerances and seeds as literals, and the search tables hold published constants (direction numbers, quantiles); naming each would hide the data they describe. The rule keeps guarding the rest of the library sources.
    files: ["test/**/*.ts", "e2e/**/*.ts", "src/search/tables.ts"],
    rules: { "@typescript-eslint/no-magic-numbers": "off" },
  },
  // The fixtures are deliberately unusual (and some deliberately broken) source text that the syntax-tree tests read as data.
  {
    ignores: [
      "app/",
      "test-results/",
      "playwright-report/",
      "test/fixtures/**/*.ts",
      "test/fixtures/**/*.tsx",
    ],
  },
);
