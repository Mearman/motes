import type { DocumentPath } from "./diagnostics.ts";
import type { ParseContext } from "./parse-context.ts";
import type { SourceComment } from "./parse-syntax.ts";
import type { Trivia } from "./schema-primitives.ts";

/** What stands around a statement or declaration in the text. */
export interface Around {
  /** The comment lines directly above it. */
  readonly above: readonly SourceComment[];
  /** The blank lines before it. */
  readonly blank: number;
  /** The comment at the end of its first line. */
  readonly trailing: SourceComment | undefined;
}

/**
 * The trivia a document keeps beside a statement or declaration, from the comments and blank lines the program has around it, with the comments' ranges recorded in the source map.
 * @param context - The parse.
 * @param path - The path of the statement or declaration.
 * @param around - What stands around it: the blank lines before it, the comment lines directly above it and the comment at the end of its first line.
 * @returns The trivia, or `undefined` when it has none.
 */
export function triviaOf(
  context: ParseContext,
  path: DocumentPath,
  around: Around,
): Trivia | undefined {
  const { above, blank, trailing } = around;
  above.forEach((comment, index) => {
    context.span(comment, [...path, "trivia", "c", index]);
  });
  if (trailing !== undefined) {
    context.span(trailing, [...path, "trivia", "t"]);
  }
  if (blank === 0 && above.length === 0 && trailing === undefined) {
    return undefined;
  }

  return {
    ...(blank > 0 ? { b: blank } : {}),
    ...(above.length > 0 ? { c: above.map((comment) => comment.text) } : {}),
    ...(trailing === undefined ? {} : { t: trailing.text }),
  };
}
