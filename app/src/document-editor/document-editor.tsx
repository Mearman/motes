import { useComputedColorScheme } from "@mantine/core";
import type { MotesDocument } from "@mearman/motes/document";
import { useState } from "react";
import type { ReactElement, ReactNode } from "react";
import { DocumentBlocksView } from "../blocks/document-blocks-view.tsx";
import { editable, editBlocks, editCode, editorState } from "./controller.ts";
import type { CodeLanguage, EditorState, Pane, TypedCode } from "./controller.ts";
import { DocumentCodeView } from "./document-code-view.tsx";
import { PaneEditor } from "./pane-editor.tsx";
import { useTypeProblems } from "./type-check.ts";

/** The props of the document editor. */
export interface DocumentEditorProps {
  /** The document the editor opens with; the editor holds it from then on. */
  readonly document: MotesDocument;
  /** The code the document was read from, which the view of its language opens with as written; undefined opens both code views as printed. */
  readonly typed?: TypedCode | undefined;
  /** Called with each new document an edit in any view makes. */
  readonly onDocument?: (document: MotesDocument) => void;
  /** What the Python view shows under its code, given the code: the run in Pyodide. */
  readonly pythonTools?: (text: string) => ReactNode;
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

/** The props of a code view of the document that is type checked while it is shown. */
interface CheckedTypeScriptProps {
  readonly dark: boolean;
  readonly state: EditorState;
  readonly onEdit: (text: string) => void;
}

/**
 * The TypeScript view of the document, with the problems of types the language service finds in it, checked only while the view is shown.
 * @param props - The editor's state and what to do with an edit.
 * @returns The view.
 */
function CheckedTypeScript(props: CheckedTypeScriptProps): ReactElement {
  const { dark, onEdit, state } = props;
  const code = state.code.typescript;
  const typeCheck = useTypeProblems(code.text, true);

  return (
    <DocumentCodeView
      dark={dark}
      diagnostics={code.diagnostics}
      language="typescript"
      onEdit={onEdit}
      readOnly={!editable(state, "typescript")}
      text={code.text}
      typeCheck={typeCheck}
    />
  );
}

/**
 * The editor of a block model: the document as blocks, TypeScript and Python, in any combination side by side. Each view is editable; an edit in one updates the document and the other two, and an edit refused (outside the dialect, or by the document's rules) is marked where it was made while the document and the other views, read only until it is fixed, stay as they were. The frame measures its own width and keeps the views chosen (`PaneEditor`).
 * @param props - The document.
 * @returns The editor.
 */
export function DocumentEditor(props: DocumentEditorProps): ReactElement {
  const { onDocument, onEnlarge, opensForBlocks = false, pythonTools, renderBar } = props;
  const [state, setState] = useState<EditorState>(() => editorState(props.document, props.typed));
  const dark = useComputedColorScheme("light") === "dark";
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
    if (language === "typescript") {
      return <CheckedTypeScript dark={dark} onEdit={edit} state={state} />;
    }
    const code = state.code[language];
    const view = (
      <DocumentCodeView
        dark={dark}
        diagnostics={code.diagnostics}
        language={language}
        onEdit={edit}
        readOnly={!editable(state, language)}
        text={code.text}
      />
    );

    return pythonTools === undefined ? (
      view
    ) : (
      <>
        {view}
        {pythonTools(code.text)}
      </>
    );
  };
  const renderPane = (pane: Pane): ReactElement =>
    pane === "blocks" ? (
      <DocumentBlocksView
        dark={dark}
        diagnostics={state.blockFindings}
        document={state.document}
        onEdit={(edit) => {
          update(editBlocks(state, edit.result));
        }}
        visible
      />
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
