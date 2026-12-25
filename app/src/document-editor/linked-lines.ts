import { StateEffect, StateField } from "@codemirror/state";
import type { Annotation } from "@codemirror/state";
import { Decoration, EditorView } from "@codemirror/view";
import type { DecorationSet } from "@codemirror/view";
import type { Span } from "@mearman/motes/document";

const LINKED_LINE = Decoration.line({ class: "cm-linkedLine" });

const setLinked = StateEffect.define<readonly Span[]>();

/** The marks on the lines of what is selected in another view, carried through edits until the next ones are given. */
export const linkedLines = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  provide: (field) => EditorView.decorations.from(field),
  update: (marks, transaction) => {
    const { doc } = transaction.state;
    let next = marks.map(transaction.changes);
    for (const effect of transaction.effects) {
      if (effect.is(setLinked)) {
        const starts = new Set<number>();
        for (const { end, start } of effect.value) {
          // A range's end is exclusive, so a range that ends with its line break stays on the line it breaks.
          const last = doc.lineAt(end - 1).number;
          for (let line = doc.lineAt(start).number; line <= last; line += 1) {
            starts.add(doc.line(line).from);
          }
        }
        next = Decoration.set(
          [...starts].map((start) => LINKED_LINE.range(start)),
          true,
        );
      }
    }

    return next;
  },
});

/**
 * Marks the lines of ranges of a code view's text, in place of those marked before, and scrolls the view, and nothing around it, so the first shows.
 * @param editor - The code view, with {@link linkedLines} among its extensions.
 * @param spans - The ranges, each of at least one character, in the text the view shows now.
 * @param annotation - What marks the change as the view's own rather than the user's.
 */
export function linkLines(
  editor: EditorView,
  spans: readonly Span[],
  annotation: Annotation<boolean>,
): void {
  if (spans.length === 0 && editor.state.field(linkedLines).size === 0) {
    return;
  }
  editor.dispatch({ annotations: annotation, effects: setLinked.of(spans) });
  const [first] = spans;
  if (first === undefined) {
    return;
  }
  const { scrollDOM } = editor;
  editor.requestMeasure({
    read: () => {
      const { clientHeight, scrollTop } = scrollDOM;
      const line = editor.lineBlockAt(first.start);

      return line.top < scrollTop || line.bottom > scrollTop + clientHeight
        ? line.top - (clientHeight - line.height) / 2
        : undefined;
    },
    write: (top) => {
      if (top !== undefined) {
        scrollDOM.scrollTop = top;
      }
    },
  });
}
