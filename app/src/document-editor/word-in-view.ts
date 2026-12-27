import { EditorSelection, EditorState } from "@codemirror/state";
import type { Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

/** The part of a name that ends where a text does, empty after anything else. */
const NAME_BEFORE = /[\p{L}\p{N}_$]*$/u;

/**
 * Scrolls the whole name before the caret into view wherever a change scrolls the caret into view. CodeMirror scrolls sideways only until the caret shows, which can leave the start of the name under the gutter, and it hides the list of completions, which hangs from that start, as if the name were scrolled away.
 * @returns The extension.
 */
export function wordInView(): Extension {
  return EditorState.transactionExtender.of((transaction) => {
    const { empty, head } = transaction.newSelection.main;
    if (!transaction.scrollIntoView || !empty) {
      return null;
    }
    const line = transaction.newDoc.lineAt(head);
    const before = line.text.slice(0, head - line.from);
    const start = line.from + before.search(NAME_BEFORE);

    return { effects: EditorView.scrollIntoView(EditorSelection.range(start, head)) };
  });
}
