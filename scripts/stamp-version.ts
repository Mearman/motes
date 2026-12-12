import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Stamps the version of a release tag into the Rust workspace (and so the crate and the Python package, whose version maturin takes from it), Cargo.lock and the manifests of both npm packages (`@mearman/motes-wasm`, and `@mearman/motes` with its dependency on it), for the release build only: nothing is committed back, so the tag stays the one record of the version.
 *
 * Usage: `node scripts/stamp-version.ts v1.2.3`.
 */

const root = join(import.meta.dirname, "..");
const tag = process.argv[2] ?? "";
const version = /^v(?<version>\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/u.exec(tag)?.groups?.version;
if (version === undefined) {
  throw new Error(`expected a tag such as v1.2.3, received "${tag}"`);
}

/**
 * Replaces the one match of a pattern in a file, failing loudly when there is none.
 * @param file - The file, relative to the repository.
 * @param pattern - What to replace.
 * @param replacement - The replacement.
 */
function replaceIn(file: string, pattern: Readonly<RegExp>, replacement: string): void {
  const path = join(root, file);
  const before = readFileSync(path, "utf8");
  const after = before.replace(pattern, replacement);
  if (after === before) {
    throw new Error(`${file} has nothing matching ${pattern.source}`);
  }
  writeFileSync(path, after);
}

const metadata: unknown = JSON.parse(
  execFileSync("cargo", ["metadata", "--format-version", "1", "--no-deps", "--offline"], {
    cwd: root,
    encoding: "utf8",
  }),
);
const members =
  typeof metadata === "object" &&
  metadata !== null &&
  "packages" in metadata &&
  Array.isArray(metadata.packages)
    ? metadata.packages.map((member: unknown) =>
        typeof member === "object" &&
        member !== null &&
        "name" in member &&
        typeof member.name === "string"
          ? member.name
          : "",
      )
    : [];
if (members.length === 0 || members.includes("")) {
  throw new Error("cargo metadata listed no workspace members");
}
// The members are read before the manifest changes, so cargo has no reason to rewrite the lockfile itself.
replaceIn("Cargo.toml", /(\[workspace\.package\]\nversion = )"[^"]*"/u, `$1"${version}"`);
replaceIn(
  "Cargo.toml",
  /(\[workspace\.dependencies\][^\n]*\n(?:#[^\n]*\n)*motes = \{ path = "crates\/motes", version = )"[^"]*"/u,
  `$1"${version}"`,
);
for (const member of members) {
  replaceIn(
    "Cargo.lock",
    new RegExp(`(name = "${member}"\\nversion = )"[^"]*"`, "u"),
    `$1"${version}"`,
  );
}
replaceIn("packages/motes-wasm/package.json", /("version": )"[^"]*"/u, `$1"${version}"`);
replaceIn("package.json", /("version": )"[^"]*"/u, `$1"${version}"`);
// npm publishes a workspace range as it is, so the facade's engine is pinned to the exact version it was released with, which the release publishes first.
replaceIn("package.json", /("@mearman\/motes-wasm": )"workspace:\*"/u, `$1"${version}"`);
process.stdout.write(`${version}\n`);
