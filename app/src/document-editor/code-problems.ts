import type { Diagnostic as Problem } from "@codemirror/lint";
import type { SourceDiagnostic } from "@mearman/motes/blocks";
import type { CodeText } from "./controller.ts";
import { atLine } from "./pane-note.ts";
import type { CodeMark, FailedPart } from "./stage-findings.ts";

/** What a code view marks. */
interface Marked {
  /** Why its text is refused. */
  readonly diagnostics: CodeText["diagnostics"];
  /** Where the running model failed. */
  readonly failures: readonly CodeMark[];
  /** What the language service found of types. */
  readonly types: readonly SourceDiagnostic[];
}

/** How a row names what a failure is marked on. */
const FAILED_PARTS: Readonly<Record<FailedPart, string>> = {
  declaration: "The part that failed",
  step: "The step that failed",
};

/**
 * The problems of a code view as its marks and the rows of its problems panel show them. Each says its line, and one failure marked on two places says which is the declaration and which the step, since the panel shows a row without the code it is about.
 * @param text - The text the view shows, which can be another than the one the problems were found in until they are found again.
 * @param marked - What the view marks.
 * @returns The problems, each within the text.
 */
export function codeProblems(text: string, marked: Marked): readonly Problem[] {
  const row = (
    { from, message, to }: Readonly<Pick<CodeMark, "from" | "message" | "to">>,
    rest: Readonly<Pick<Problem, "severity" | "source">>,
  ): Problem => {
    const start = Math.min(from, text.length);

    return {
      ...rest,
      from: start,
      message: atLine(text, start, message),
      to: Math.min(Math.max(to, start), text.length),
    };
  };

  return [
    ...marked.diagnostics.map(({ from, reason, to }) =>
      row({ from, message: reason, to }, { severity: "error" }),
    ),
    ...marked.failures.map(({ from, message, part, source, to }) =>
      row(
        { from, message: part === undefined ? message : `${FAILED_PARTS[part]}. ${message}`, to },
        { severity: "error", source },
      ),
    ),
    ...marked.types.map(({ length, message, severity, start }) =>
      row(
        { from: start, message, to: start + length },
        { severity: severity === "suggestion" ? "info" : severity, source: "TypeScript" },
      ),
    ),
  ];
}
