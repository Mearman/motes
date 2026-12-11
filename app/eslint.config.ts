import exadev from "@exadev/eslint-config";
import { defineConfig } from "eslint/config";

export default defineConfig(
  {
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
  },
  ...exadev,
  { ignores: ["dist/", "dev-dist/"] },
  { settings: { react: { version: "19" } } },
);
