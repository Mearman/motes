import {
  documentHash,
  parsePython,
  parseTypeScript,
  printPython,
  printTypeScript,
} from "@mearman/motes/document";
import type {
  Diagnostic,
  MotesDocument,
  ParseDiagnostic,
  PrintedProgram,
  Span,
} from "@mearman/motes/document";

/** A view of the document: the blocks, the TypeScript or the Python. */
export type Pane = "blocks" | "python" | "typescript";

/** The views in their fixed order, which the share link's letters and the toggles follow. */
export const PANES: readonly Pane[] = ["blocks", "typescript", "python"];

/** A language a code view shows. */
export type CodeLanguage = Exclude<Pane, "blocks">;

/** What a code view shows: its text, the hash of the document the text stands for, and why the text is refused when it is. */
export interface CodeText {
  readonly text: string;
  /** The hash of the document the text reads as, or of the document it was printed from. */
  readonly hash: string;
  /** Why the text is outside the dialect or refused by the document's rules; empty for text that reads as the document. */
  readonly diagnostics: readonly ParseDiagnostic[];
  /** Where the text prints each node of the document, outermost first; empty for a refused text, whose nodes are not known. */
  readonly spans: readonly Span[];
}

/**
 * The editor's state: the one document every view projects, the text of each code view, and the view holding an edit that was refused, whose findings the other views wait on, read only, until it is fixed or undone.
 */
export interface EditorState {
  readonly document: MotesDocument;
  readonly code: Readonly<Record<CodeLanguage, CodeText>>;
  /** The findings of a block edit the validator refused, marked on the blocks. */
  readonly blockFindings: readonly Diagnostic[];
  /** The view whose edit is refused, or undefined when every view shows the document. */
  readonly refused: Pane | undefined;
}

const PRINTERS: Readonly<Record<CodeLanguage, (document: MotesDocument) => PrintedProgram>> = {
  python: printPython,
  typescript: printTypeScript,
};

const PARSERS = { python: parsePython, typescript: parseTypeScript } as const;

function printed(language: CodeLanguage, document: MotesDocument): CodeText {
  return { ...PRINTERS[language](document), diagnostics: [], hash: documentHash(document) };
}

/** The text a document was read from, in the language it was written in. */
export interface TypedCode {
  readonly language: CodeLanguage;
  readonly text: string;
}

/**
 * What a code view shows for the text a document was read from: the text as written, with the nodes where it writes them.
 * @param code - What the view shows as printed from the document.
 * @param typed - The text the document was read from.
 * @returns What the view shows.
 */
function asTyped(code: CodeText, typed: TypedCode): CodeText {
  const read = PARSERS[typed.language](typed.text);

  return { ...code, spans: read.ok ? read.spans : [], text: typed.text };
}

/**
 * The editor's state for a document: both code views printed from it, or the view of the language it was written in showing the text it was read from, as written.
 * @param document - The document.
 * @param typed - The text the document was read from, or undefined for a document that was not read from code.
 * @returns The state.
 */
export function editorState(document: MotesDocument, typed?: TypedCode): EditorState {
  const code = {
    python: printed("python", document),
    typescript: printed("typescript", document),
  };

  return {
    blockFindings: [],
    code:
      typed === undefined
        ? code
        : { ...code, [typed.language]: asTyped(code[typed.language], typed) },
    document,
    refused: undefined,
  };
}

/**
 * A new document from one view: the code views that do not show it already are printed again, and a view whose text already reads as the document keeps its own text, so a reformatting typed in a view stays as typed.
 * @param state - The state.
 * @param document - The new document.
 * @returns The state with the new document.
 */
function withDocument(state: EditorState, document: MotesDocument): EditorState {
  const hash = documentHash(document);
  const keep = (language: CodeLanguage): CodeText => {
    const current = state.code[language];

    return current.hash === hash && current.diagnostics.length === 0
      ? current
      : printed(language, document);
  };

  return {
    blockFindings: [],
    code: { python: keep("python"), typescript: keep("typescript") },
    document,
    refused: undefined,
  };
}

/**
 * Takes an edit made in the blocks: a valid document replaces the editor's, and a draft the schema or the validator refuses leaves the document as it was, with its findings marked on the blocks and the code views read only until it is fixed.
 * @param state - The state.
 * @param edit - The blocks' document, or the findings that refuse it.
 * @returns The new state.
 */
export function editBlocks(
  state: EditorState,
  edit:
    | { readonly document: MotesDocument; readonly ok: true }
    | { readonly diagnostics: readonly Diagnostic[]; readonly ok: false },
): EditorState {
  if (!edit.ok) {
    return { ...state, blockFindings: edit.diagnostics, refused: "blocks" };
  }

  return withDocument(state, edit.document);
}

/**
 * Takes text typed in a code view. Text that reads as a document (in the dialect, accepted by the validator) replaces the editor's document, keeping the blocks' positions, and the other code view is printed again unless the document means the same (a change of spacing or comments' places that the hash ignores leaves it alone). Text outside the dialect or refused by the document's rules is kept in its view with its findings, the document is left as it was, and the other views are read only until it is fixed.
 * @param state - The state.
 * @param language - The view typed in.
 * @param text - Its text.
 * @returns The new state.
 */
export function editCode(state: EditorState, language: CodeLanguage, text: string): EditorState {
  const result = PARSERS[language](text);
  if (!result.ok) {
    const hash = state.code[language].hash;

    return {
      ...state,
      code: {
        ...state.code,
        [language]: { diagnostics: result.diagnostics, hash, spans: [], text },
      },
      refused: language,
    };
  }
  // The code carries no block positions, so the blocks stay where the user put them.
  const document: MotesDocument =
    state.document.ui === undefined
      ? result.document
      : { ...result.document, ui: state.document.ui };
  const next = withDocument(state, document);

  return {
    ...next,
    code: {
      ...next.code,
      [language]: { diagnostics: [], hash: documentHash(document), spans: result.spans, text },
    },
  };
}

/**
 * Whether a view takes edits now: every view does while none holds a refused edit, and only the view holding one does while it does.
 * @param state - The state.
 * @param pane - The view.
 * @returns Whether it is editable.
 */
export function editable(state: EditorState, pane: Pane): boolean {
  return state.refused === undefined || state.refused === pane;
}
