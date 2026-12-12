import type { Options } from "semantic-release";

type ReleaseLevel = "major" | "minor" | "patch" | false;

interface CommitType {
  readonly type: string;
  readonly release: ReleaseLevel;
}

/**
 * The conventional-commit types this project uses and what each releases. commitlint's allowed types (commitlint.config.ts imports this) and commit-analyzer's rules both derive from it, so a type cannot release without being accepted by commit validation, or the reverse. Only changes a user of the app or the package can notice release.
 */
export const commitTypes: readonly CommitType[] = [
  { type: "feat", release: "minor" },
  { type: "fix", release: "patch" },
  { type: "perf", release: "patch" },
  { type: "revert", release: "patch" },
  { type: "refactor", release: false },
  { type: "docs", release: false },
  { type: "style", release: false },
  { type: "test", release: false },
  { type: "build", release: false },
  { type: "ci", release: false },
  { type: "chore", release: false },
];

/**
 * Runs on `main` after the checks pass. Picks the next version from the commits since the last tag, creates the tag and the GitHub Release, and nothing else: every package, the npm package `@mearman/motes` included, is built from that tag and published by the jobs after the release in the same run of `.github/workflows/ci.yml`, which publish `@mearman/motes` only once `@mearman/motes-wasm` at the same version is on the registry. Nothing is committed back: the tag is the version.
 */
const config: Options = {
  branches: ["main"],
  plugins: [
    [
      "@semantic-release/commit-analyzer",
      {
        preset: "conventionalcommits",
        releaseRules: [
          { breaking: true, release: "major" },
          ...commitTypes.map((t) => ({ type: t.type, release: t.release })),
        ],
      },
    ],
    ["@semantic-release/release-notes-generator", { preset: "conventionalcommits" }],
    "@semantic-release/github",
  ],
};

export default config;
