import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { ROOT } from "./support/workflow.ts";

/** Every tracked file, by its path from the root of the repository. */
const FILES = execFileSync("git", ["ls-files", "-z"], { cwd: ROOT, encoding: "utf8" })
  .split("\0")
  .filter((path) => path !== "");
/** The README of each package, which its registry shows beside the files it ships. */
const READMES = FILES.filter((path) => /^(?:crates|packages)\/[^/]+\/README\.md$/u.test(path));
/** A fenced block, whose names are of the reader's own files. */
const FENCED = /^```.*?^```/gmsu;
/** The name a page asks the reader to save a program under, a file of the reader's own too. */
const SAVED = /(?:\bas|\breplace) `[^`]+`/gu;
/** Text set as code that is the name or the path of one file. */
const FILE_NAME = /`((?:[\w.-]+\/)*[\w.-]*\w\.(?:json|mjs|pyi?|rs|toml|ts|typed))`/gu;

describe("the README of each package", () => {
  it.each(READMES)("%s names only files the package or the repository has", (readme) => {
    const text = readFileSync(join(ROOT, readme), "utf8").replace(FENCED, "").replace(SAVED, "");
    const names = [...text.matchAll(FILE_NAME)].flatMap(([, name]) => name ?? []);
    const missing = names.filter(
      (name) =>
        !FILES.includes(name) &&
        !FILES.some((path) => path.startsWith(`${dirname(readme)}/`) && path.endsWith(`/${name}`)),
    );
    expect(missing).toEqual([]);
  });
});
