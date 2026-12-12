import { javascript } from "@codemirror/lang-javascript";
import { python } from "@codemirror/lang-python";
import { lintGutter, setDiagnostics } from "@codemirror/lint";
import type { Diagnostic } from "@codemirror/lint";
import { Annotation, Compartment, EditorState } from "@codemirror/state";
import type { Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import type { Language, SourceDiagnostic } from "@mearman/motes/blocks";
import { basicSetup } from "codemirror";
import { useEffect, useRef } from "react";
import type { ReactElement } from "react";
import { codeTheme } from "../theme/code-theme.ts";
import { codeView } from "./editor.css.ts";

/** The props of the code view. */
export interface CodeViewProps {
  /** The program text the view shows. */
  readonly source: string;
  readonly language: Language;
  readonly fileName: string;
  /** Called with the text after each edit the user makes, never for a change of `source`. */
  readonly onEdit: (source: string) => void;
  readonly diagnostics: readonly SourceDiagnostic[];
  /** Whether the view is drawn in the dark scheme; a change swaps the theme in place, keeping the text, selection and undo history. */
  readonly dark: boolean;
}

/**
 * The highlighting of a language's code.
 * @param language - The language.
 * @param fileName - The file name, whose extension selects a dialect.
 * @returns The extension, none for a language the code view does not highlight.
 */
function highlightingOf(language: Language, fileName: string): Extension {
  if (language.id === "py") {
    return python();
  }
  if (language.id !== "ts") {
    return [];
  }

  return javascript({
    jsx: fileName.endsWith("x"),
    typescript: !/\.[cm]?jsx?$/.test(fileName),
  });
}

/** Marks a change that comes from a new `source` rather than from the user, so it is not reported as an edit. */
const FROM_SOURCE = Annotation.define<boolean>();

function lintOf(diagnostics: readonly SourceDiagnostic[], length: number): Diagnostic[] {
  return diagnostics.map((diagnostic) => {
    const from = Math.min(diagnostic.start, length);

    return {
      from,
      message: diagnostic.message,
      severity: diagnostic.severity === "suggestion" ? "info" : diagnostic.severity,
      to: Math.min(from + diagnostic.length, length),
    };
  });
}

/**
 * The code view: the program as text, highlighted, with the language's diagnostics underlined and listed in the gutter. Edits are reported as they are made; a new `source` from outside replaces the text only when it differs, keeping the selection where it can.
 * @param props - The view's props.
 * @returns The view.
 */
export function CodeView(props: CodeViewProps): ReactElement {
  const { dark, diagnostics, fileName, language, onEdit, source } = props;
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const theme = useRef(new Compartment());
  const highlighting = useRef(new Compartment());
  const initial = useRef({ dark, source });
  const edit = useRef(onEdit);
  useEffect(() => {
    edit.current = onEdit;
  }, [onEdit]);

  useEffect(() => {
    const parent = host.current;
    if (parent === null) {
      return undefined;
    }
    const editor = new EditorView({
      parent,
      state: EditorState.create({
        // The editor is made once, with the first source; later sources, themes and diagnostics are dispatched to it below.
        doc: initial.current.source,
        extensions: [
          basicSetup,
          lintGutter(),
          highlighting.current.of([]),
          theme.current.of(codeTheme(initial.current.dark ? "dark" : "light")),
          // The content is a tab stop of its own, so the scroller around it holds focusable content, as a scrollable region must for keyboard users.
          EditorView.contentAttributes.of({ "aria-label": "Code", tabindex: "0" }),
          EditorView.updateListener.of((update) => {
            const outside = update.transactions.some(
              (transaction) => transaction.annotation(FROM_SOURCE) === true,
            );
            if (update.docChanged && !outside) {
              edit.current(update.state.doc.toString());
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
    // The editor is made once; later sources, themes and diagnostics are dispatched to it below. eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const editor = view.current;
    if (editor === null || editor.state.doc.toString() === source) {
      return;
    }
    const head = Math.min(editor.state.selection.main.head, source.length);
    editor.dispatch({
      annotations: FROM_SOURCE.of(true),
      changes: { from: 0, insert: source, to: editor.state.doc.length },
      selection: { anchor: head },
    });
  }, [source]);

  useEffect(() => {
    view.current?.dispatch({
      effects: [
        theme.current.reconfigure(codeTheme(dark ? "dark" : "light")),
        highlighting.current.reconfigure(highlightingOf(language, fileName)),
      ],
    });
  }, [dark, fileName, language]);

  useEffect(() => {
    const editor = view.current;
    if (editor !== null) {
      editor.dispatch(setDiagnostics(editor.state, lintOf(diagnostics, editor.state.doc.length)));
    }
  }, [diagnostics, source]);

  return <div className={codeView} ref={host} />;
}
