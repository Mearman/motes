import type { DocumentPath } from "./diagnostics.ts";
import type { Printer } from "./print-context.ts";
import type { Statement } from "./schema-nodes.ts";

/**
 * Prints the colon and the indented body of a compound statement, which ends without its line break. A body that holds no statement besides comments ends with `pass`, since Python needs a statement.
 * @param p - The printer.
 * @param statements - The body.
 * @param path - The path of the array holding the body.
 */
export function suite(p: Printer, statements: readonly Statement[], path: DocumentPath): void {
  const w = p.writer;
  w.write(":");
  w.newline();
  w.indent();
  p.statements(statements, path);
  if (statements.every((step) => step.k === "comment")) {
    w.write("pass");
  } else {
    w.unbreak();
  }
  w.dedent();
}
