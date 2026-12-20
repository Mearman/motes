import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** The repository's root. */
const ROOT = join(import.meta.dirname, "..");
/** The address GitHub Pages serves the app at, which the old project address redirects to, so a link written there takes a visitor through a redirect and a package's page names a host that no longer serves. */
const OLD_HOST = "mearman.github.io/motes";

/**
 * The files that name where the app is, for a reader or for a package registry: the repository's and the crates' READMEs, the documentation, the command line's help text, and the metadata of each package.
 * @returns Their paths from the repository's root.
 */
function documented(): readonly string[] {
  const crates = readdirSync(join(ROOT, "crates"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => join("crates", entry.name));

  return [
    "README.md",
    "package.json",
    "Cargo.toml",
    ...readdirSync(join(ROOT, "docs"))
      .filter((name) => name.endsWith(".md"))
      .map((name) => join("docs", name)),
    ...crates.flatMap((crate) => [
      join(crate, "README.md"),
      join(crate, "pyproject.toml"),
      join(crate, "src", "args.rs"),
    ]),
  ].filter((path) => {
    try {
      readFileSync(join(ROOT, path));

      return true;
    } catch {
      // A crate has some of these files and not others.
      return false;
    }
  });
}

describe("where the documentation says the app is", () => {
  it("covers the files that name it", () => {
    const files = documented();
    expect(files).toContain("README.md");
    expect(files).toContain(join("crates", "motes-cli", "README.md"));
    expect(files).toContain(join("crates", "motes-cli", "src", "args.rs"));
    expect(files).toContain(join("crates", "motes-py", "pyproject.toml"));
  });

  it("names the address Pages serves, never the project address that redirects to it", () => {
    const stale = documented().filter((path) =>
      readFileSync(join(ROOT, path), "utf8").includes(OLD_HOST),
    );
    expect(stale).toEqual([]);
  });
});
