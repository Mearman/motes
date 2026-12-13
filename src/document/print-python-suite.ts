import type { DocumentPath } from "./diagnostics.ts";
import type { Printer } from "./print-context.ts";
import type { Statement } from "./schema.ts";

/**
 * Prints the colon and the indented body of a compound statement, which ends without its line break. An empty body is `pass`.
 * @param p - The printer.
 * @param statements - The body.
 * @param path - The path of the array holding the body.
 */
export function suite(p: Printer, statements: readonly Statement[], path: DocumentPath): void {
  const w = p.writer;
  w.write(":");
  w.newline();
  w.indent();
  if (statements.length === 0) {
    w.write("pass");
  } else {
    p.statements(statements, path);
    w.unbreak();
  }
  w.dedent();
}
