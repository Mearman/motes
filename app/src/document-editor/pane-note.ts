import type { SourceDiagnostic } from "@mearman/motes/blocks";
import { editable } from "./controller.ts";
import type { CodeLanguage, EditorState, Pane } from "./controller.ts";
import type { CodeMark, StageFinding } from "./stage-findings.ts";

/** What a view says under itself: the first problem it marks, or why it takes no edits. */
export interface PaneNote {
  readonly kind: "locked" | "problem";
  readonly text: string;
}

/** The name each view is shown by. */
export const PANE_TITLES: Readonly<Record<Pane, string>> = {
  blocks: "Blocks",
  python: "Python",
  typescript: "TypeScript",
};

/** How a sentence names the view that holds a refused edit. */
const HOLDERS: Readonly<Record<Pane, string>> = {
  blocks: "The blocks hold",
  python: "The Python holds",
  typescript: "The TypeScript holds",
};

/**
 * What a problem at an offset of a text says, with its line.
 * @param text - The text.
 * @param from - The offset.
 * @param reason - What is wrong.
 * @returns The sentence.
 */
export function atLine(text: string, from: number, reason: string): string {
  return `Line ${String(text.slice(0, from).split("\n").length)}: ${reason}`;
}

function lockedBy(state: EditorState): PaneNote | undefined {
  return state.refused === undefined
    ? undefined
    : {
        kind: "locked",
        text: `${HOLDERS[state.refused]} an edit that is not accepted, so this view is the last accepted model and takes no edits until that one is fixed or undone.`,
      };
}

/** What a code view marks besides the reasons its text is refused. */
interface CodeProblems {
  /** Where the running model failed. */
  readonly failures: readonly CodeMark[];
  /** What the language service found of types. */
  readonly types?: readonly SourceDiagnostic[];
}

/**
 * What a code view says under itself: that another view holds a refused edit, or its own first problem, in words and not only as a mark in the gutter: why the text is refused, else where the running model stopped, else the first error of types.
 * @param state - The editor's state.
 * @param language - The view.
 * @param problems - What else the view marks.
 * @returns The note, or undefined for a view with nothing to say.
 */
export function codeNote(
  state: EditorState,
  language: CodeLanguage,
  problems: CodeProblems,
): PaneNote | undefined {
  if (!editable(state, language)) {
    return lockedBy(state);
  }
  const { diagnostics, text } = state.code[language];
  const [refusal] = diagnostics;
  if (refusal !== undefined) {
    return { kind: "problem", text: atLine(text, refusal.from, refusal.reason) };
  }
  const failure = problems.failures.findLast(({ source }) => source === "Stage");
  if (failure !== undefined) {
    return { kind: "problem", text: atLine(text, failure.from, failure.message) };
  }
  const type = problems.types?.find(({ severity }) => severity === "error");

  return type === undefined
    ? undefined
    : { kind: "problem", text: atLine(text, type.start, type.message) };
}

/**
 * What the blocks say under themselves, as {@link codeNote} says of a code view.
 * @param state - The editor's state.
 * @param findings - What is marked on the blocks.
 * @returns The note, or undefined for blocks with nothing to say.
 */
export function blocksNote(
  state: EditorState,
  findings: readonly Pick<StageFinding, "message">[],
): PaneNote | undefined {
  if (!editable(state, "blocks")) {
    return lockedBy(state);
  }
  const [first] = findings;

  return first === undefined ? undefined : { kind: "problem", text: first.message };
}
