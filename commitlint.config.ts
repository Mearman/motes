import { commitTypes } from "./release.config.ts";

/** Commit bodies are written with semantic line breaks and wrapped at this width. */
const BODY_MAX_LINE_LENGTH = 100;

export default {
  extends: ["@commitlint/config-conventional"],
  rules: {
    "body-max-line-length": [2, "always", BODY_MAX_LINE_LENGTH],
    "type-enum": [2, "always", commitTypes.map((t) => t.type)],
  },
};
