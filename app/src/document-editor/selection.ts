import type { DocumentPath, Span } from "@mearman/motes/document";
import type { CodeLanguage, CodeText } from "./controller.ts";

/** What the user has selected in the editor, in the view it was selected in: a caret in a code view, or a block. A step of a traced rule is chosen in the inspector, in none of the views. */
export type Selection =
  | { readonly offset: number; readonly pane: CodeLanguage }
  | { readonly pane: "blocks" | "trace"; readonly path: DocumentPath };

/** The parts of the document that the model's own block shows and a line of the program's own prints: the imports and the export, and the model's name and title. */
const MODEL_PARTS: readonly DocumentPath[] = [[], ["name"], ["title"]];

function samePath(a: DocumentPath, b: DocumentPath): boolean {
  return a.length === b.length && a.every((step, index) => b[index] === step);
}

/**
 * The node of the document a caret in a code view is on: the innermost that prints the character after the caret, taking a caret in a line's indentation to the line's first character and one at the line's end to its last.
 * @param code - What the code view shows.
 * @param offset - The caret's UTF-16 offset in the text.
 * @returns The node's path, or undefined on a blank line and in text that is refused.
 */
export function pathAtCaret(code: CodeText, offset: number): DocumentPath | undefined {
  const start = code.text.lastIndexOf("\n", offset - 1) + 1;
  const newline = code.text.indexOf("\n", offset);
  const line = code.text.slice(start, newline === -1 ? undefined : newline);
  if (line.trim() === "") {
    return undefined;
  }
  const first = start + line.length - line.trimStart().length;
  const last = start + line.trimEnd().length - 1;
  const at = Math.min(Math.max(offset, first), last);

  // The spans are sorted outermost first, so the last that holds the character is the innermost.
  return code.spans.findLast((span) => span.start <= at && at < span.end)?.path;
}

/**
 * What a code view shows for a node of the document: the first line of the text that prints it.
 * @param code - The text, with where it prints each node.
 * @param path - The node's path.
 * @returns The line, or undefined for a node the text prints nothing of.
 */
export function firstLineOf(
  code: Pick<CodeText, "spans" | "text">,
  path: DocumentPath,
): string | undefined {
  const [span] = spansOfPath(code, path);

  return span === undefined ? undefined : code.text.slice(span.start, span.end).split("\n", 1)[0];
}

/**
 * The ranges of a code view's text that print a node of the document, or the nearest node holding it when the language prints nothing for the node itself. The model itself is its own lines (its imports, its name and title, and its export) and not the whole program.
 * @param code - What the code view shows.
 * @param path - The node's path.
 * @returns The ranges; none for a node the text prints nothing of, or in text that is refused.
 */
export function spansOfPath(code: Pick<CodeText, "spans">, path: DocumentPath): readonly Span[] {
  if (path.length === 0) {
    return code.spans.filter((span) => MODEL_PARTS.some((part) => samePath(part, span.path)));
  }
  for (let length = path.length; length > 0; length -= 1) {
    const holder = path.slice(0, length);
    const spans = code.spans.filter((span) => samePath(span.path, holder));
    if (spans.length > 0) {
      return spans;
    }
  }

  return [];
}
