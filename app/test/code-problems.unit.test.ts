import { describe, expect, it } from "vitest";
import { codeProblems } from "../src/document-editor/code-problems.ts";
import type { CodeMark } from "../src/document-editor/stage-findings.ts";

const TEXT = 'm.rule("graze", (me) => {\n  let found = pick(cows);\n});\n';
const RULE = "m.rule";
const STEP = "let found = pick(cows);";
const SAID = 'The rule "graze" failed: pick needs a non-empty list';

function markOf(part: CodeMark["part"], words: string): CodeMark {
  const from = TEXT.indexOf(words);

  return {
    from,
    message: SAID,
    source: "Stage",
    to: from + words.length,
    ...(part === undefined ? {} : { part }),
  };
}

describe("the rows of the problems panel", () => {
  it("tell the declaration that failed from the step, for one failure marked on both", () => {
    const rows = codeProblems(TEXT, {
      diagnostics: [],
      failures: [markOf("declaration", RULE), markOf("step", STEP)],
      types: [],
    });
    expect(rows.map(({ message }) => message)).toEqual([
      `Line 1: The part that failed. ${SAID}`,
      `Line 2: The step that failed. ${SAID}`,
    ]);
  });

  it("say their line whatever found the problem", () => {
    const from = TEXT.indexOf(STEP);
    const rows = codeProblems(TEXT, {
      diagnostics: [
        {
          column: 3,
          construct: STEP,
          from,
          line: 2,
          origin: "dialect",
          reason: "refused",
          to: from + 1,
        },
      ],
      failures: [markOf(undefined, STEP)],
      types: [
        { length: 1, message: "typed", severity: "suggestion", start: from, syntactic: false },
      ],
    });
    expect(rows.map(({ message }) => message)).toEqual([
      "Line 2: refused",
      `Line 2: ${SAID}`,
      "Line 2: typed",
    ]);
  });

  it("stay within a text shorter than the one the problems were found in", () => {
    const [row] = codeProblems("m", {
      diagnostics: [],
      failures: [markOf("step", STEP)],
      types: [],
    });
    expect(row).toMatchObject({ from: 1, to: 1 });
  });
});
