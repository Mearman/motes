import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { examplesOf } from "../scripts/doc-examples.ts";
import { ROOT } from "./support/workflow.ts";

/** Every tracked page. */
const PAGES = execFileSync("git", ["ls-files", "-z", "*.md"], { cwd: ROOT, encoding: "utf8" })
  .split("\0")
  .filter((path) => path !== "");

const PAGE = [
  "## One",
  "",
  "Save this as `a.ts` beside a document such as [`x.json`](../x.json) and run `node a.ts x.json`.",
  "",
  "```ts",
  "first();",
  "```",
  "",
  "It prints:",
  "",
  "```text",
  "1",
  "```",
  "",
  "```python",
  "second()",
  "```",
  "",
  "## Two",
  "",
  "It prints:",
  "",
  "```text",
  "2",
  "```",
  "",
].join("\n");

describe("the programs of a page", () => {
  it("are read with their file, command, input and output", () => {
    expect(examplesOf(PAGE).examples).toEqual([
      {
        code: "first();\n",
        command: "node a.ts x.json",
        file: "a.ts",
        input: "../x.json",
        language: "ts",
        line: 5,
        output: "1\n",
      },
    ]);
  });

  it("are faulted for what they lack, and never take the next section's output", () => {
    expect(examplesOf(PAGE).faults).toEqual([
      "the python program at line 15 lacks the file to save it as, the command that runs it, what it prints",
    ]);
  });
});

describe("every program of the documentation", () => {
  it.each(PAGES)("in %s says how to run it and what it prints", (page) => {
    expect(examplesOf(readFileSync(join(ROOT, page), "utf8")).faults).toEqual([]);
  });
});
