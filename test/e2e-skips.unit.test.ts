import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** The browser checks' directory. */
const E2E = join(import.meta.dirname, "..", "e2e");

/** A check that skips itself or is marked to be fixed, at run time or always: `test.skip(`, `test.fixme(`, `describe.skip(` and the like. */
const SKIP = /\b(?:test|it|describe)(?:\.describe)?\.(?:skip|fixme)\s*\(/u;

/** The checks allowed to skip, as `file: line text`. None is: a browser check that cannot run fails, so a broken launch or a missing feature is seen rather than passed over. */
const ALLOWED: readonly string[] = [];

describe("the browser checks", () => {
  it("never skip themselves", () => {
    const skips = readdirSync(E2E, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith(".ts"))
      .flatMap((entry) => {
        const path = join(entry.parentPath, entry.name);

        return readFileSync(path, "utf8")
          .split("\n")
          .filter((line) => SKIP.test(line))
          .map((line) => `${entry.name}: ${line.trim()}`);
      })
      .filter((skip) => !ALLOWED.includes(skip));
    expect(skips).toEqual([]);
  });

  it("write only storage keys the app reads", () => {
    const APP = join(import.meta.dirname, "..", "app", "src");
    const read = (directory: string): string[] =>
      readdirSync(directory, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile() && entry.name.endsWith(".ts"))
        .map((entry) => readFileSync(join(entry.parentPath, entry.name), "utf8"));
    const app = read(APP).join("\n");
    const written = read(E2E).flatMap((text) => [...text.matchAll(/"(motes-layout[\w-]*)"/gu)]);
    // A key a check writes that the app no longer reads leaves the check on the app's defaults without failing, as a renamed layout key once did.
    const stale = written.map((match) => match[1] ?? "").filter((key) => !app.includes(`"${key}"`));
    expect(stale).toEqual([]);
  });
});
