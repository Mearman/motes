import { Text, useComputedColorScheme } from "@mantine/core";
import type { DocumentPath, MotesDocument, Span } from "@mearman/motes/document";
import { useCallback, useMemo, useState } from "react";
import type { ReactElement, ReactNode } from "react";
import { DocumentBlocksView } from "../blocks/document-blocks-view.tsx";
import type { StageFailure } from "../workbench/status-store.ts";
import type { ShownStep } from "../workbench/trace-store.ts";
import { editable, editBlocks, editCode, editorState } from "./controller.ts";
import type { CodeLanguage, EditorState, Pane, TypedCode } from "./controller.ts";
import { DocumentCodeView, UNLINKED, UNMARKED } from "./document-code-view.tsx";
import { paneNote } from "./document-editor.css.ts";
import { PaneEditor } from "./pane-editor.tsx";
import { blocksNote, codeNote } from "./pane-note.ts";
import type { PaneNote } from "./pane-note.ts";
import { useCodeTarget } from "./reveal.ts";
import type { CodeTarget, Revealing } from "./reveal.ts";
import { pathAtCaret, spansOfPath } from "./selection.ts";
import type { Selection } from "./selection.ts";
import { markOfRaised, marksOf, stageFindings } from "./stage-findings.ts";
import type { CodeMark, Raised, StageFinding } from "./stage-findings.ts";
import { useTypeProblems } from "./type-check.ts";

/** What the tools under the Python view work on. */
export interface PythonTools {
  /** The code the view shows. */
  readonly text: string;
  /** Whether the code is the model as it stands, which the stage runs: not while it is an edit that is refused, nor while another view holds one, when it is the model accepted last. */
  readonly accepted: boolean;
}

/** The props of the document editor. */
export interface DocumentEditorProps {
  /** The document the editor opens with; the editor holds it from then on. */
  readonly document: MotesDocument;
  /** The code the document was read from, which the view of its language opens with as written; undefined opens both code views as printed. */
  readonly typed?: TypedCode | undefined;
  /** Called with each new document an edit in any view makes. */
  readonly onDocument?: (document: MotesDocument) => void;
  /** What stopped the running model, marked where it happened in each view while the editor shows the document that ran. */
  readonly failure?: StageFailure | undefined;
  /** Set anew each time the user asks to see where the running model stopped: every view scrolls there, wherever its caret is. */
  readonly asked?: object | undefined;
  /** The exception the code last raised when it was run in Python, with that code: its line is marked while the Python view shows the same code. */
  readonly raised?: (Raised & { readonly text: string }) | undefined;
  /** The step of a traced rule to select, or undefined for none; a step chosen anew is selected over what was selected in the views since. */
  readonly traced?: ShownStep | undefined;
  /** What the Python view shows under its code: what runs it in Pyodide. */
  readonly pythonTools?: (tools: PythonTools) => ReactNode;
  /** Places the control that picks the views, as the source panel puts it in its header's row; the editor draws it on a bar of its own without this. */
  readonly renderBar?: (control: ReactNode) => ReactNode;
  /**
   * Gives the editor more height, called with the pixels it lacks for the blocks when it is too short for them and shows the code in their place. Without it the editor says nothing of the height; a page that cannot grow the editor leaves it out.
   * @param lacking - How many pixels the views' area must grow by.
   */
  readonly onEnlarge?: (lacking: number) => void;
  /** Whether an editor that opens too short for the blocks is enlarged for them at once; it offers a button otherwise. */
  readonly opensForBlocks?: boolean;
}

/** No findings, for a model that has not failed. */
const NO_FINDINGS: readonly StageFinding[] = [];

/** The properties of {@link Noted}. */
interface NotedProps {
  readonly children: ReactNode;
  readonly note: PaneNote | undefined;
}

/**
 * A view with what it says under itself, announced as it changes.
 * @param props - The view and its note.
 * @returns Both.
 */
function Noted(props: NotedProps): ReactElement {
  const { children, note } = props;

  return (
    <>
      {children}
      <div aria-live="polite">
        {note === undefined ? undefined : (
          <Text
            c={note.kind === "problem" ? "red" : "dimmed"}
            className={paneNote}
            component="p"
            data-note={note.kind}
            size="xs"
          >
            {note.text}
          </Text>
        )}
      </div>
    </>
  );
}

/** The props of a code view of the document that is type checked while it is shown. */
interface CheckedTypeScriptProps {
  readonly dark: boolean;
  readonly failures: readonly CodeMark[];
  readonly linked: readonly Span[];
  readonly onCaret: (offset: number) => void;
  readonly reveal: CodeTarget | undefined;
  readonly state: EditorState;
  readonly onEdit: (text: string) => void;
}

/**
 * The TypeScript view of the document, with the problems of types the language service finds in it, checked only while the view is shown.
 * @param props - The editor's state, what is marked in the view, and what to do with an edit and a move of the caret.
 * @returns The view.
 */
function CheckedTypeScript(props: CheckedTypeScriptProps): ReactElement {
  const { dark, failures, linked, onCaret, onEdit, reveal, state } = props;
  const code = state.code.typescript;
  const typeCheck = useTypeProblems(code.text, true);

  return (
    <Noted note={codeNote(state, "typescript", { failures, types: typeCheck.problems })}>
      <DocumentCodeView
        dark={dark}
        diagnostics={code.diagnostics}
        failures={failures}
        language="typescript"
        linked={linked}
        onCaret={onCaret}
        onEdit={onEdit}
        readOnly={!editable(state, "typescript")}
        reveal={reveal}
        text={code.text}
        typeCheck={typeCheck}
      />
    </Noted>
  );
}

/**
 * The editor of a block model: the document as blocks, TypeScript and Python, in any combination side by side. Each view is editable; an edit in one updates the document and the other two, and an edit refused (outside the dialect, or by the document's rules) is marked where it was made while the document and the other views, read only until it is fixed, stay as they were. What is selected in one view, the node at a code view's caret or a block, is marked in the others, and a failure of the running model is marked in all three on the rule or other declaration that failed and on the step it failed at, and scrolled to. Each view says under itself the first problem it marks, or that it waits on another view's refused edit. The frame measures its own width and keeps the views chosen (`PaneEditor`).
 * @param props - The document.
 * @returns The editor.
 */
export function DocumentEditor(props: DocumentEditorProps): ReactElement {
  const {
    asked,
    failure,
    onDocument,
    onEnlarge,
    opensForBlocks = false,
    pythonTools,
    raised,
    renderBar,
    traced,
  } = props;
  const [state, setState] = useState<EditorState>(() => editorState(props.document, props.typed));
  const dark = useComputedColorScheme("light") === "dark";
  const [selection, setSelection] = useState<Selection | undefined>(undefined);
  // Where the model stopped is brought into view when it stops, when a run in Python raises an exception and when the user asks, until something else is selected.
  const [revealing, setRevealing] = useState<Revealing>();
  const [followed, setFollowed] = useState(traced);
  if (traced !== followed) {
    setFollowed(traced);
    if (traced !== undefined) {
      setSelection({ pane: "trace", path: traced.path });
      setRevealing(undefined);
    } else if (selection?.pane === "trace") {
      setSelection(undefined);
    }
  }
  const [seen, setSeen] = useState<Pick<DocumentEditorProps, "asked" | "failure" | "raised">>({});
  if (seen.asked !== asked || seen.failure !== failure || seen.raised !== raised) {
    setSeen({ asked, failure, raised });
    if (raised !== undefined && raised !== seen.raised) {
      setRevealing({ asked: false, source: "Python" });
    } else if (failure !== undefined && failure !== seen.failure) {
      setRevealing({ asked: false, source: "Stage" });
    } else if (asked !== undefined && asked !== seen.asked) {
      setRevealing({ asked: true, source: "Stage" });
    }
  }
  const select = (next: Selection): void => {
    setSelection(next);
    setRevealing(undefined);
  };
  const selected =
    selection === undefined || "path" in selection
      ? selection?.path
      : pathAtCaret(state.code[selection.pane], selection.offset);
  const linked = useMemo(() => {
    const linkedIn = (language: CodeLanguage): readonly Span[] =>
      selected === undefined || selection?.pane === language
        ? UNLINKED
        : spansOfPath(state.code[language], selected);

    return { python: linkedIn("python"), typescript: linkedIn("typescript") };
  }, [selected, selection?.pane, state.code]);
  const findings = useMemo(
    () => (failure === undefined ? NO_FINDINGS : stageFindings(state.document, failure)),
    [failure, state.document],
  );
  const failures = useMemo(() => {
    const marksIn = (language: CodeLanguage): readonly CodeMark[] =>
      findings.length === 0 ? UNMARKED : marksOf(state.code[language], findings);

    const { python } = state.code;

    return {
      python:
        raised?.text === python.text
          ? [...marksIn("python"), markOfRaised(python.text, raised)]
          : marksIn("python"),
      typescript: marksIn("typescript"),
    };
  }, [findings, raised, state.code]);
  const reveal = {
    python: useCodeTarget(revealing, failures.python),
    typescript: useCodeTarget(revealing, failures.typescript),
  };
  const stopped = findings.at(-1)?.path;
  const revealBlock = useMemo(
    () =>
      revealing?.source === "Stage" && stopped !== undefined
        ? { asked: revealing.asked, path: stopped }
        : undefined,
    [revealing, stopped],
  );
  const blockFindings = useMemo(
    () => [...state.blockFindings, ...findings],
    [findings, state.blockFindings],
  );
  // A block put down only empties the selection made in the blocks: moving to a code view puts it down too, once the caret there is already the selection.
  const selectBlock = useCallback((path: DocumentPath | undefined): void => {
    if (path !== undefined) {
      setRevealing(undefined);
    }
    setSelection((current) => {
      if (path !== undefined) {
        return { pane: "blocks", path };
      }

      return current?.pane === "blocks" ? undefined : current;
    });
  }, []);
  const update = (next: EditorState): void => {
    setState(next);
    if (next.document !== state.document) {
      onDocument?.(next.document);
    }
  };
  const codeOf = (language: CodeLanguage): ReactElement => {
    const edit = (text: string): void => {
      update(editCode(state, language, text));
    };
    const onCaret = (offset: number): void => {
      select({ offset, pane: language });
    };
    if (language === "typescript") {
      return (
        <CheckedTypeScript
          dark={dark}
          failures={failures.typescript}
          linked={linked.typescript}
          onCaret={onCaret}
          onEdit={edit}
          reveal={reveal.typescript}
          state={state}
        />
      );
    }
    const code = state.code[language];
    const view = (
      <Noted note={codeNote(state, language, { failures: failures[language] })}>
        <DocumentCodeView
          dark={dark}
          diagnostics={code.diagnostics}
          failures={failures[language]}
          language={language}
          linked={linked[language]}
          onCaret={onCaret}
          onEdit={edit}
          readOnly={!editable(state, language)}
          reveal={reveal[language]}
          text={code.text}
        />
      </Noted>
    );

    return pythonTools === undefined ? (
      view
    ) : (
      <>
        {view}
        {pythonTools({
          accepted: state.refused === undefined,
          text: code.text,
        })}
      </>
    );
  };
  const renderPane = (pane: Pane): ReactElement =>
    pane === "blocks" ? (
      <Noted note={blocksNote(state, blockFindings)}>
        <DocumentBlocksView
          dark={dark}
          diagnostics={blockFindings}
          document={state.document}
          linked={selection?.pane === "blocks" ? undefined : selected}
          onEdit={(edit) => {
            update(editBlocks(state, edit.result));
          }}
          onSelect={selectBlock}
          reveal={revealBlock}
          visible
        />
      </Noted>
    ) : (
      codeOf(pane)
    );

  return (
    <PaneEditor
      blocksNeedHeight
      opensForBlocks={opensForBlocks}
      renderPane={renderPane}
      {...(onEnlarge === undefined ? {} : { onEnlarge })}
      {...(renderBar === undefined ? {} : { renderBar })}
    />
  );
}
