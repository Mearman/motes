import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { examplesOf } from "../../scripts/doc-examples.ts";

const ROOT = join(import.meta.dirname, "..", "..");

/** A program a page of the documentation shows whole. */
export interface DocumentedProgram {
  /** The page and the line it starts at. */
  readonly at: string;
  readonly code: string;
}

/**
 * Every program the documentation shows whole in a language.
 * @param language - The language, as its fence names it.
 * @returns The programs, in the order of the pages.
 */
export function documentedPrograms(language: "python" | "ts"): readonly DocumentedProgram[] {
  const pages = execFileSync("git", ["ls-files", "-z", "*.md"], { cwd: ROOT, encoding: "utf8" })
    .split("\0")
    .filter((path) => path !== "");

  return pages.flatMap((page) =>
    examplesOf(readFileSync(join(ROOT, page), "utf8"))
      .examples.filter((example) => example.language === language)
      .map(({ code, line }) => ({ at: `${page}:${String(line)}`, code })),
  );
}
