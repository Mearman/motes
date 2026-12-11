import exadev from "@exadev/eslint-config";
import { defineConfig } from "eslint/config";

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
  { ignores: ["app/"] },
);
