import { parser } from "@lezer/python";
import { describe, expect, it } from "vitest";
import { errorsOf } from "../src/document/parse-lezer.ts";
import { pythonSyntax } from "../src/document/parse-python-syntax.ts";

/** How many times each program repeats its two lines: enough to carry it well past the four thousand characters at which the fault shows. */
const REPEATS = 1000;

/** Valid programs on which Lezer's Python grammar reports errors when it reads a comment or a blank line past about four thousand characters. */
const LONG_PROGRAMS = [
  { name: "blank lines", text: "x = 1\n\n".repeat(REPEATS) },
  { name: "comments", text: "# a comment\nx = 1\n".repeat(REPEATS) },
] as const;

/** `squeeze` gives the grammar the program without its comments and blank lines because of a fault in the grammar (issue 121). The first test fails once a version of `@lezer/python` reads these programs whole: that is the signal to delete `src/document/parse-python-squeeze.ts` and read the program's own text. */
describe.each(LONG_PROGRAMS)("a long valid Python program with $name", (program) => {
  it("still makes Lezer's Python grammar report errors on the raw text, so the squeeze is needed", () => {
    expect(
      errorsOf(parser.parse(program.text)),
      "@lezer/python now reads this program whole: delete parse-python-squeeze.ts and parse the raw text (issue 121)",
    ).not.toEqual([]);
  });

  it("is read by the Python reader with no errors", () => {
    expect(pythonSyntax(program.text).errors).toEqual([]);
  });
});
