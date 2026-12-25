import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import table from "./fixtures/model-api-members.json" with { type: "json" };
import { ROOT } from "./support/workflow.ts";

/** A row of a table of two code names. */
const ROW = /^\| `(?<typescript>[^`]+)` +\| `(?<python>[^`]+)` +\|/gmu;

describe("the page on declaring models", () => {
  it("pairs every name that differs between the languages, and no other", () => {
    const page = readFileSync(join(ROOT, "docs", "model-api.md"), "utf8");
    const shown = [...page.matchAll(ROW)].map(({ groups }) => [groups?.typescript, groups?.python]);
    // A list's length is an operator in Python, so the page writes the call a reader makes rather than the method behind it.
    const differing = table.members
      .filter(({ python, typescript }) => python !== typescript)
      .map(({ python, typescript }) => [typescript, python === "__len__" ? "len()" : python]);
    const byName = (pairs: readonly (readonly (string | undefined)[])[]): readonly string[] =>
      [...new Set(pairs.map((pair) => pair.join(" ")))].sort((a, b) => a.localeCompare(b));

    expect(byName(shown)).toEqual(byName(differing));
  });
});
