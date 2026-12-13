import { printProgram } from "./print-program.ts";
import { PYTHON } from "./print-python.ts";
import { TYPESCRIPT } from "./print-typescript.ts";
import type { DocumentPath } from "./diagnostics.ts";
import type { PrintedProgram, PrintOptions } from "./print-program.ts";
import type { MotesDocument } from "./schema.ts";
import type { Span } from "./print-writer.ts";

/**
 * Prints a document as TypeScript that calls the model API: the program a hand-written model is, with the document's comments and blank lines as trivia and a span for each node.
 * @param document - A document that passed `checkDocument`.
 * @param options - The module the model API is imported from.
 * @returns The text and its source map.
 */
export function printTypeScript(
  document: MotesDocument,
  options: Readonly<PrintOptions> = {},
): PrintedProgram {
  return printProgram(TYPESCRIPT, document, options);
}

/**
 * Prints a document as Python that calls the model API, with the same meaning as `printTypeScript`: operations whose Python builtin differs from the engine's (division, remainder) call the model API's own functions, and every number is a float.
 * @param document - A document that passed `checkDocument`.
 * @param options - The module the model API is imported from.
 * @returns The text and its source map.
 */
export function printPython(
  document: MotesDocument,
  options: Readonly<PrintOptions> = {},
): PrintedProgram {
  return printProgram(PYTHON, document, options);
}

/**
 * The node a character of a printed program prints.
 * @param program - A printed program.
 * @param offset - A UTF-16 offset into its text.
 * @returns The path of the innermost span holding the character, or `undefined` for whitespace between spans.
 */
export function pathAt(program: PrintedProgram, offset: number): DocumentPath | undefined {
  let found: Span | undefined;
  for (const span of program.spans) {
    if (span.start <= offset && offset < span.end) {
      found = span;
    }
  }

  return found?.path;
}

/**
 * The ranges of a printed program that print a node.
 * @param program - A printed program.
 * @param path - A path in the document.
 * @returns The spans with that path, outermost first; empty when the node prints nowhere.
 */
export function spansOf(program: PrintedProgram, path: DocumentPath): readonly Span[] {
  const wanted = JSON.stringify(path);

  return program.spans.filter((span) => JSON.stringify(span.path) === wanted);
}
