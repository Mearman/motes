import { javascript } from "@codemirror/lang-javascript";
import { python } from "@codemirror/lang-python";
import { lintGutter, setDiagnostics } from "@codemirror/lint";
import { Annotation, Compartment, EditorState } from "@codemirror/state";
import type { Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import type { SourceDiagnostic } from "@mearman/motes/blocks";
import type { ParseDiagnostic, Span } from "@mearman/motes/document";
import type { TypeCheck } from "./type-check.ts";
import { basicSetup } from "codemirror";
import { useEffect, useRef } from "react";
import type { ReactElement } from "react";
import { codeView } from "../editor/editor.css.ts";
import type { CodeMark } from "./stage-findings.ts";
import { codeTheme } from "../theme/code-theme.ts";
import type { CodeLanguage } from "./controller.ts";
import { linkedLines, linkLines } from "./linked-lines.ts";
import { onceShown, scrollToLine } from "./reveal.ts";
import type { CodeTarget } from "./reveal.ts";
import { wordInView } from "./word-in-view.ts";

/** The props of a code view of the document. */
export interface DocumentCodeViewProps {
  readonly language: CodeLanguage;
  /** The text the view shows. */
  readonly text: string;
  /** Called with the text after each edit the user makes, never for a change of `text`. */
  readonly onEdit: (text: string) => void;
  /** Called with the caret's offset when the user moves it or comes back to the view, never for a change of `text`. A view shown on its own has no other to tell, and leaves it out. */
  readonly onCaret?: (offset: number) => void;
  /** The ranges of the text that print what is selected in another view, whose lines are marked and scrolled to. */
  readonly linked?: readonly Span[];
  /** Why the text is refused, marked in place. */
  readonly diagnostics: readonly ParseDiagnostic[];
  /** Where the running model failed, marked in place; the text itself is not refused. */
  readonly failures?: readonly CodeMark[];
  /** A place to scroll to, once the view is shown and again for each new object; the user is not taken away from text being typed unless they asked. */
  readonly reveal?: CodeTarget | undefined;
  /** What the language service found of types, marked in place beside the parser's findings, for a view that is type checked. */
  readonly typeCheck?: TypeCheck;
  /** Whether the view takes no edits, while another view holds a refused edit. */
  readonly readOnly: boolean;
  readonly dark: boolean;
}

/**
 * Whether a view takes edits: a read-only view refuses them and is not editable content, so assistive technology and the browser treat it as read only too.
 * @param readOnly - Whether the view is read only.
 * @returns The extensions.
 */
function lockOf(readOnly: boolean): Extension {
  return [EditorState.readOnly.of(readOnly), EditorView.editable.of(!readOnly)];
}

/** No problems of types, for a view that is not type checked. */
const NO_PROBLEMS: readonly SourceDiagnostic[] = [];

/** No ranges, for a view that nothing selected elsewhere is marked in. */
export const UNLINKED: readonly Span[] = [];

/** No failures, for a view of a model that runs. */
export const UNMARKED: readonly CodeMark[] = [];

/** Marks a change that comes from a new `text` or from the ranges linked to another view rather than from the user, so it is reported neither as an edit nor as a move of the caret. */
const FROM_PROPS = Annotation.define<boolean>();

/**
 * A code view of the document: CodeMirror with the language's highlighting, the reasons a text is refused and where the running model failed marked on the ranges they name, the lines of what is selected in another view marked and scrolled to, a failure to bring into view scrolled to, and read only while another view holds a refused edit.
 * @param props - The view's props.
 * @returns The view.
 */
export function DocumentCodeView(props: DocumentCodeViewProps): ReactElement {
  const { dark, diagnostics, language, linked = UNLINKED, onCaret, onEdit, readOnly, text } = props;
  const { failures = UNMARKED, reveal, typeCheck } = props;
  const typeProblems = typeCheck?.problems ?? NO_PROBLEMS;
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const theme = useRef(new Compartment());
  const lock = useRef(new Compartment());
  const initial = useRef({ dark, language, readOnly, text });
  const edit = useRef(onEdit);
  const caret = useRef(onCaret);
  useEffect(() => {
    edit.current = onEdit;
    caret.current = onCaret;
  }, [onCaret, onEdit]);

  useEffect(() => {
    const parent = host.current;
    if (parent === null) {
      return undefined;
    }
    const first = initial.current;
    const editor = new EditorView({
      parent,
      state: EditorState.create({
        doc: first.text,
        extensions: [
          basicSetup,
          lintGutter(),
          linkedLines,
          wordInView(),
          first.language === "python" ? python() : javascript(),
          theme.current.of(codeTheme(first.dark ? "dark" : "light")),
          lock.current.of(lockOf(first.readOnly)),
          // The content is a tab stop of its own, so the scroller around it holds focusable content, as a scrollable region must for keyboard users.
          EditorView.contentAttributes.of({
            "aria-label": first.language === "python" ? "Python" : "TypeScript",
            tabindex: "0",
          }),
          EditorView.updateListener.of((update) => {
            const outside = update.transactions.some(
              (transaction) => transaction.annotation(FROM_PROPS) === true,
            );
            if (update.docChanged && !outside) {
              edit.current(update.state.doc.toString());
            }
            const returned = update.focusChanged && update.view.hasFocus;
            if ((update.docChanged || update.selectionSet || returned) && !outside) {
              caret.current?.(update.state.selection.main.head);
            }
          }),
        ],
      }),
    });
    view.current = editor;

    return () => {
      editor.destroy();
      view.current = null;
    };
  }, []);

  useEffect(() => {
    const editor = view.current;
    if (editor === null || editor.state.doc.toString() === text) {
      return;
    }
    const head = Math.min(editor.state.selection.main.head, text.length);
    editor.dispatch({
      annotations: FROM_PROPS.of(true),
      changes: { from: 0, insert: text, to: editor.state.doc.length },
      selection: { anchor: head },
    });
  }, [text]);

  useEffect(() => {
    const editor = view.current;
    const parent = host.current;
    if (editor === null || parent === null) {
      return undefined;
    }
    linkLines(editor, linked, FROM_PROPS.of(true));
    const [first] = linked;

    return first === undefined
      ? undefined
      : onceShown(parent, () => {
          scrollToLine(editor, first.start);
        });
  }, [linked, text]);

  useEffect(() => {
    const editor = view.current;
    if (editor === null) {
      return;
    }
    const length = editor.state.doc.length;
    editor.dispatch(
      setDiagnostics(editor.state, [
        ...diagnostics.map((diagnostic) => ({
          from: Math.min(diagnostic.from, length),
          message: diagnostic.reason,
          severity: "error" as const,
          to: Math.min(Math.max(diagnostic.to, diagnostic.from), length),
        })),
        ...failures.map(({ from, message, source, to }) => ({
          from: Math.min(from, length),
          message,
          severity: "error" as const,
          source,
          to: Math.min(to, length),
        })),
        ...typeProblems.map((problem) => ({
          from: Math.min(problem.start, length),
          message: problem.message,
          severity: problem.severity === "suggestion" ? ("info" as const) : problem.severity,
          source: "TypeScript",
          to: Math.min(problem.start + problem.length, length),
        })),
      ]),
    );
  }, [diagnostics, failures, text, typeProblems]);

  useEffect(() => {
    const editor = view.current;
    const parent = host.current;
    if (editor === null || parent === null || reveal === undefined) {
      return undefined;
    }

    return onceShown(parent, () => {
      if (reveal.asked || !editor.hasFocus) {
        scrollToLine(editor, Math.min(reveal.from, editor.state.doc.length));
      }
    });
  }, [reveal]);

  useEffect(() => {
    view.current?.dispatch({
      effects: [
        theme.current.reconfigure(codeTheme(dark ? "dark" : "light")),
        lock.current.reconfigure(lockOf(readOnly)),
      ],
    });
  }, [dark, readOnly]);

  return (
    <div
      className={codeView}
      data-diagnostics={diagnostics.length}
      data-failures={failures.length}
      data-type-checked={typeCheck?.checked}
      data-type-problems={typeCheck?.problems.length}
      ref={host}
    />
  );
}
