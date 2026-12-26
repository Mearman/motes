import type { EditorView } from "@codemirror/view";
import { useMemo } from "react";
import type { DocumentPath } from "@mearman/motes/document";
import type { CodeMark } from "./stage-findings.ts";

/** A place of a code view to scroll to. Asking for the same place again is another object, so the view scrolls to it again. */
export interface CodeTarget {
  /** Whether the user asked to see it. A view being typed in is not scrolled away from its caret otherwise. */
  readonly asked: boolean;
  /** The UTF-16 offset in the text the view shows. */
  readonly from: number;
}

/** A node of the document for the blocks to scroll to, as {@link CodeTarget} is for a code view. */
export interface BlockTarget {
  readonly asked: boolean;
  readonly path: DocumentPath;
}

/** What the editor brings into view: where the running model stopped or the line a run in Python raised an exception at. */
export interface Revealing {
  readonly asked: boolean;
  readonly source: CodeMark["source"];
}

/**
 * Where a code view scrolls to for what the editor brings into view: the innermost of the places it is marked at, which is the step a rule failed at when that is known.
 * @param revealing - What is brought into view, or undefined for nothing.
 * @param marks - What the view marks, the innermost of each source last.
 * @returns The place, the same object until what is brought into view or where it is changes; undefined for nothing.
 */
export function useCodeTarget(
  revealing: Revealing | undefined,
  marks: readonly CodeMark[],
): CodeTarget | undefined {
  const from = marks.findLast(({ source }) => source === revealing?.source)?.from;

  return useMemo(
    () =>
      revealing === undefined || from === undefined ? undefined : { asked: revealing.asked, from },
    [from, revealing],
  );
}

/** The line each code view was last asked to scroll to, by the request, so an earlier one still under way gives way to it. */
const latest = new WeakMap<EditorView, object>();

/**
 * Scrolls a code view, and nothing around it, so the line at an offset shows, from its start and in the middle of the view when it did not. The heights of the lines not drawn yet are estimates, which drawing them corrects, so the view is read again in the next frame until the line is drawn and in sight, another is asked for or the view is taken off the screen.
 * @param editor - The code view.
 * @param offset - The offset, in the text the view shows now.
 */
export function scrollToLine(editor: EditorView, offset: number): void {
  const { scrollDOM } = editor;
  const request = {};
  latest.set(editor, request);
  // A view left scrolled along a long line hides the start of every line, the one asked for with them, whether or not it is level with the view.
  scrollDOM.scrollLeft = 0;
  const step = (reached: number | undefined): void => {
    if (latest.get(editor) !== request || scrollDOM.clientHeight === 0) {
      return;
    }
    editor.requestMeasure({
      read: () => {
        const { clientHeight, scrollTop } = scrollDOM;
        const drawn = editor.coordsAtPos(offset);
        const line = editor.lineBlockAt(offset);
        if (drawn === null) {
          return { drawn: false, top: line.top - (clientHeight - line.height) / 2 };
        }
        const top = drawn.top - scrollDOM.getBoundingClientRect().top;
        const bottom = top + drawn.bottom - drawn.top;

        return top >= 0 && bottom <= clientHeight
          ? undefined
          : { drawn: true, top: scrollTop + (top + bottom - clientHeight) / 2 };
      },
      write: (to) => {
        // A line drawn at the text's edge, where the view scrolls no further, is as near the middle as it goes.
        if (to === undefined || (to.drawn && scrollDOM.scrollTop === reached)) {
          return;
        }
        scrollDOM.scrollTop = to.top;
        const { scrollTop } = scrollDOM;
        requestAnimationFrame(() => {
          step(to.drawn ? scrollTop : undefined);
        });
      },
    });
  };
  step(undefined);
}

/**
 * Calls a function as soon as an element has a height: at once, or when it is shown, as a pane drawn hidden is.
 * @param element - The element.
 * @param then - What to call, once.
 * @returns A function that stops waiting.
 */
export function onceShown(element: HTMLElement, then: () => void): () => void {
  const shown = new ResizeObserver(() => {
    if (element.clientHeight > 0) {
      shown.disconnect();
      then();
    }
  });
  if (element.clientHeight > 0) {
    then();
  } else {
    shown.observe(element);
  }

  return () => {
    shown.disconnect();
  };
}
